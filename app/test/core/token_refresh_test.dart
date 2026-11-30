import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/api/api_error.dart';
import 'package:studyspot/core/api/dio_api_client.dart';
import 'package:studyspot/core/auth/session.dart';
import 'package:studyspot/core/auth/token_store.dart';
import 'package:studyspot/core/models/support.dart';
import 'package:studyspot/features/support/repository.dart';

/// Answers HTTP calls from a script instead of the network.
class ScriptedAdapter implements HttpClientAdapter {
  ScriptedAdapter(this.answer);

  final ({int status, Object body}) Function(RequestOptions request) answer;
  final List<String> calls = [];

  @override
  Future<ResponseBody> fetch(RequestOptions options,
      Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    calls.add('${options.method} ${options.path} ${options.headers['Authorization'] ?? '-'}');
    final a = answer(options);
    return ResponseBody.fromString(jsonEncode(a.body), a.status, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

Map<String, Object> tokens(String n) => {
      'accessToken': 'access-$n',
      'expiresIn': 900,
      'refreshToken': 'refresh-$n',
      'user': {
        'id': '00000000-0000-4000-8000-000000000001',
        'email': 'dev@studyspot.test',
        'displayName': 'Dev User',
        'role': 'user',
      },
    };

const unauthenticated = {'code': 'UNAUTHENTICATED', 'message': 'Token expired'};

void main() {
  test('TC-M5-10 expired access token is renewed once and the call retried; '
      'a refused renewal ends the session', () async {
    // Part 1: the 15-minute access token expired, the refresh token is valid.
    var store = MemoryTokenStore()
      ..access = 'access-1'
      ..refresh = 'refresh-1';
    var adapter = ScriptedAdapter((r) {
      if (r.path == '/auth/refresh') return (status: 200, body: tokens('2'));
      final auth = r.headers['Authorization'];
      return auth == 'Bearer access-2'
          ? (status: 200, body: {'noise': 'quiet'})
          : (status: 401, body: unauthenticated);
    });
    var api = DioApiClient(
        tokens: store, dio: Dio(BaseOptions(baseUrl: 'https://test'))..httpClientAdapter = adapter);
    var session = Session(api: api, tokens: store);
    await session.restore();

    final prefs = await api.getPreferences();
    expect(prefs.noise, 'quiet');
    expect(store.access, 'access-2');
    expect(store.refresh, 'refresh-2', reason: 'rotated refresh token is stored');
    expect(adapter.calls, [
      'GET /me/preferences Bearer access-1',
      'POST /auth/refresh Bearer access-1',
      'GET /me/preferences Bearer access-2',
    ]);
    expect(session.isSignedIn, isTrue);

    // Part 2: the refresh token is refused too (14 days without use, SEC-009).
    store = MemoryTokenStore()
      ..access = 'access-old'
      ..refresh = 'refresh-old';
    adapter = ScriptedAdapter((r) => (status: 401, body: unauthenticated));
    api = DioApiClient(
        tokens: store, dio: Dio(BaseOptions(baseUrl: 'https://test'))..httpClientAdapter = adapter);
    session = Session(api: api, tokens: store);
    await session.restore();

    await expectLater(api.getPreferences(), throwsA(isA<ApiError>()));
    expect(session.isSignedIn, isFalse);
    expect(session.expiredMessage, contains('sign in again'));
    expect(store.access, isNull);
    expect(adapter.calls.length, 2, reason: 'one call + one refresh, no loop');
  });

  test('TC-M1-144 a suspended account (403 ACCOUNT_SUSPENDED) is reported once, with no token refresh; '
      'the support request itself never ends the session', () async {
    const suspended = {
      'code': 'NOT_ALLOWED',
      'message': 'This account has been suspended. Contact support if you think this is a mistake.',
      'details': {'reason': 'ACCOUNT_SUSPENDED'},
    };
    final store = MemoryTokenStore()
      ..access = 'access-1'
      ..refresh = 'refresh-1';
    final adapter = ScriptedAdapter((r) {
      if (r.path == '/support/tickets') return (status: 201, body: {'reference': 'SUP-ABC123'});
      return (status: 403, body: suspended);
    });
    final api = DioApiClient(
        tokens: store, dio: Dio(BaseOptions(baseUrl: 'https://test'))..httpClientAdapter = adapter);
    var suspendedCalls = 0;
    var unauthorizedCalls = 0;
    api.onAccountSuspended = () => suspendedCalls++;
    api.onUnauthorized = () => unauthorizedCalls++;

    await expectLater(
      api.getPreferences(),
      throwsA(isA<ApiError>().having((e) => e.reason, 'reason', 'ACCOUNT_SUSPENDED')),
    );
    expect(suspendedCalls, 1);
    expect(unauthorizedCalls, 0);
    expect(adapter.calls, ['GET /me/preferences Bearer access-1'], reason: 'no refresh attempted');

    // The support request carries the token (marks it signed in) and works.
    final reference = await api.createSupportTicket(
      topic: SupportTopic.accountSuspended,
      accountEmail: 'a@studyspot.test',
      replyEmail: 'a@studyspot.test',
      message: 'Please review.',
    );
    expect(reference, 'SUP-ABC123');
    expect(adapter.calls.last, 'POST /support/tickets Bearer access-1');
    expect(suspendedCalls, 1);
  });

  test('TC-M1-164 restored session: Contact support loads the account through the protected path, '
      'and the request goes out with a fresh token; a failed renewal never signs out', () async {
    // A JWT-shaped token whose exp is the given time (the signature is not checked here).
    String jwt(String name, DateTime exp) {
      String part(Map<String, Object> m) =>
          base64Url.encode(utf8.encode(jsonEncode(m))).replaceAll('=', '');
      final seconds = exp.millisecondsSinceEpoch ~/ 1000;
      return '${part({'alg': 'HS256'})}.${part({'sub': name, 'exp': seconds})}.sig';
    }

    final expired = jwt('old', DateTime.now().subtract(const Duration(minutes: 1)));
    final fresh = jwt('new', DateTime.now().add(const Duration(minutes: 15)));
    expect(jwtExpiry(fresh)!.isAfter(DateTime.now()), isTrue);
    expect(jwtExpiry('access-1'), isNull);

    // Part 1: GET /me with the expired token is renewed and retried; the user is loaded.
    var store = MemoryTokenStore()
      ..access = expired
      ..refresh = 'refresh-1';
    var adapter = ScriptedAdapter((r) {
      if (r.path == '/auth/refresh') {
        return (status: 200, body: {...tokens('2'), 'accessToken': fresh});
      }
      if (r.path == '/support/tickets') return (status: 201, body: {'reference': 'SUP-ABC123'});
      return r.headers['Authorization'] == 'Bearer $fresh'
          ? (status: 200, body: tokens('2')['user']!)
          : (status: 401, body: unauthenticated);
    });
    var api = DioApiClient(
        tokens: store, dio: Dio(BaseOptions(baseUrl: 'https://test'))..httpClientAdapter = adapter);
    var session = Session(api: api, tokens: store);
    await session.restore();
    final repo = SupportRepository(api, session);

    expect(await repo.loadOwnEmail(), 'dev@studyspot.test');
    expect(session.user?.email, 'dev@studyspot.test');
    expect(adapter.calls, [
      'GET /me Bearer $expired',
      'POST /auth/refresh Bearer $expired',
      'GET /me Bearer $fresh',
    ]);

    // Still fresh: the request goes straight out with it.
    await repo.send(
      topic: SupportTopic.other,
      accountEmail: 'dev@studyspot.test',
      replyEmail: 'dev@studyspot.test',
      message: 'Hello',
    );
    expect(adapter.calls.last, 'POST /support/tickets Bearer $fresh');
    expect(adapter.calls, hasLength(4));

    // Part 2: the token expired while the student was writing; the backend would just ignore
    // it, so the client renews it first and the request is sent with the new one.
    store.access = expired;
    adapter.calls.clear();
    await repo.send(
      topic: SupportTopic.other,
      accountEmail: 'dev@studyspot.test',
      replyEmail: 'dev@studyspot.test',
      message: 'Hello again',
    );
    expect(adapter.calls, [
      'POST /auth/refresh Bearer $expired',
      'POST /support/tickets Bearer $fresh',
    ]);

    // Part 3: the renewal is refused (or the network fails): the request still goes out,
    // and nobody is signed out by it.
    store = MemoryTokenStore()
      ..access = expired
      ..refresh = 'refresh-old';
    adapter = ScriptedAdapter((r) => r.path == '/support/tickets'
        ? (status: 201, body: {'reference': 'SUP-ABC124'})
        : (status: 401, body: unauthenticated));
    api = DioApiClient(
        tokens: store, dio: Dio(BaseOptions(baseUrl: 'https://test'))..httpClientAdapter = adapter);
    session = Session(api: api, tokens: store);
    await session.restore();
    final reference = await SupportRepository(api, session).send(
      topic: SupportTopic.other,
      accountEmail: 'dev@studyspot.test',
      replyEmail: 'dev@studyspot.test',
      message: 'Help',
    );
    expect(reference, 'SUP-ABC124');
    expect(adapter.calls, [
      'POST /auth/refresh Bearer $expired',
      'POST /support/tickets Bearer $expired',
    ]);
    expect(session.isSignedIn, isTrue);
    expect(session.expiredMessage, isNull);
    expect(store.access, expired);
  });
}
