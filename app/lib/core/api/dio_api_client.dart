import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../auth/token_store.dart';
import '../config.dart';
import '../models/auth.dart';
import '../models/noise.dart';
import '../models/preferences.dart';
import '../models/receipt.dart';
import '../models/rewards.dart';
import '../models/studymatch.dart';
import '../models/support.dart';
import '../models/review.dart';
import '../models/survey.dart';
import '../models/venue.dart';
import 'api_client.dart';
import 'api_error.dart';

/// Talks to the real backend over HTTPS (EIR-008, SEC-003).
class DioApiClient extends ApiClient {
  DioApiClient({required this.tokens, String? baseUrl, Dio? dio})
    : _dio =
          dio ??
          Dio(
            BaseOptions(
              baseUrl: baseUrl ?? AppConfig.baseUrl,
              connectTimeout: AppConfig.requestTimeout,
              receiveTimeout: AppConfig.requestTimeout,
              contentType: 'application/json',
            ),
          ) {
    _dio.interceptors.add(InterceptorsWrapper(onRequest: _addAuthHeader));
  }

  final Dio _dio;
  final TokenStore tokens;

  /// AuthInterceptor: adds `Authorization: Bearer <token>` to every call.
  Future<void> _addAuthHeader(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    final token = await tokens.readAccessToken();
    if (token != null) options.headers['Authorization'] = 'Bearer $token';
    handler.next(options);
  }

  /// Runs one request and turns every failure into an [ApiError].
  ///
  /// Access tokens last 15 minutes. On a 401 from a protected call, swap the
  /// refresh token for new tokens and retry once (app/README.md). If that
  /// fails too, the session is over (SEC-009).
  Future<Response<dynamic>> _send(
    Future<Response<dynamic>> Function() request, {
    bool isAuthCall = false,
  }) async {
    try {
      return await request();
    } on DioException catch (e) {
      final error = _toApiError(e);
      if (error.reason == 'ACCOUNT_SUSPENDED' && !isAuthCall) {
        onAccountSuspended?.call();
      }
      if (!error.isUnauthenticated || isAuthCall) throw error;
      if (await _refreshTokens()) {
        try {
          return await request();
        } on DioException catch (retryError) {
          final second = _toApiError(retryError);
          if (second.isUnauthenticated) onUnauthorized?.call();
          throw second;
        }
      }
      onUnauthorized?.call();
      throw error;
    }
  }

  /// One refresh at a time: calls that fail together share it, because each
  /// refresh token works only once (it is rotated).
  Future<bool>? _refreshing;

  Future<bool> _refreshTokens() {
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _doRefresh() async {
    final refreshToken = await tokens.readRefreshToken();
    if (refreshToken == null || refreshToken.isEmpty) return false;
    try {
      final fresh = await refresh(refreshToken);
      await tokens.save(
        accessToken: fresh.accessToken,
        refreshToken: fresh.refreshToken,
      );
      return true;
    } on ApiError {
      return false;
    }
  }

  /// Before a call whose answer does not say when a token expired (the
  /// support request ignores a stale token instead of answering 401): renew
  /// the access token unless it is good for at least another minute. Never
  /// ends the session. A refused or failed renewal leaves the stored tokens as
  /// they are, and the next protected call deals with it as usual.
  Future<void> _renewIfExpiring() async {
    final access = await tokens.readAccessToken();
    if (access == null) return; // signed out: nothing to renew
    final expiry = jwtExpiry(access);
    final soon = DateTime.now().add(const Duration(minutes: 1));
    if (expiry != null && expiry.isAfter(soon)) return;
    await _refreshTokens();
  }

  ApiError _toApiError(DioException e) {
    switch (e.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
        return ApiError.timeout;
      case DioExceptionType.badResponse:
        return ApiError.fromBody(e.response?.data, e.response?.statusCode);
      default:
        return ApiError.network;
    }
  }

  Map<String, dynamic> _json(Response<dynamic> r) =>
      (r.data as Map).cast<String, dynamic>();

  @override
  Future<bool> wakeUp() async {
    try {
      final r = await _dio.get<dynamic>(
        '/health',
        options: Options(receiveTimeout: AppConfig.wakeUpTimeout),
      );
      return r.statusCode == 200;
    } on DioException {
      return false;
    }
  }

  @override
  Future<AuthTokens> register({
    required String email,
    required String password,
    required String displayName,
  }) async {
    final r = await _send(
      () => _dio.post<dynamic>(
        '/auth/register',
        data: {
          'email': email,
          'password': password,
          'displayName': displayName,
          'termsAccepted': true,
        },
      ),
      isAuthCall: true,
    );
    return AuthTokens.fromJson(_json(r));
  }

  @override
  Future<AuthTokens> login({
    required String email,
    required String password,
  }) async {
    final r = await _send(
      () => _dio.post<dynamic>(
        '/auth/login',
        data: {'email': email, 'password': password},
      ),
      isAuthCall: true,
    );
    return AuthTokens.fromJson(_json(r));
  }

  @override
  Future<String> staffSignIn({
    required String email,
    required String password,
  }) async {
    final r = await _send(
      () => _dio.post<dynamic>(
        '/staff/session',
        data: {'email': email, 'password': password},
      ),
      isAuthCall: true,
    );
    return _json(r)['staffToken'] as String;
  }

  @override
  Future<AuthTokens> refresh(String refreshToken) async {
    final r = await _send(
      () => _dio.post<dynamic>(
        '/auth/refresh',
        data: {'refreshToken': refreshToken},
      ),
      isAuthCall: true,
    );
    return AuthTokens.fromJson(_json(r));
  }

  @override
  Future<void> logout(String refreshToken) async {
    await _send(
      () => _dio.post<dynamic>(
        '/auth/logout',
        data: {'refreshToken': refreshToken},
      ),
      isAuthCall: true,
    );
  }

  @override
  Future<AuthUser> getMe() async {
    final r = await _send(() => _dio.get<dynamic>('/me'));
    return AuthUser.fromJson(_json(r));
  }

  @override
  Future<AccountUpdate> updateMe({
    String? displayName,
    String? currentPassword,
    String? newPassword,
  }) async {
    final r = await _send(() => _dio.patch<dynamic>('/me', data: {
          'displayName': ?displayName,
          'currentPassword': ?currentPassword,
          'newPassword': ?newPassword,
        }));
    return AccountUpdate.fromJson(_json(r));
  }

  @override
  Future<StudyMatchAnswer> askStudyMatch(
    String text, {
    double? lat,
    double? lng,
    List<StudyMatchMessage> history = const [],
  }) async {
    final r = await _send(() => _dio.post<dynamic>(
          '/studymatch',
          data: {
            'text': text,
            'lat': ?lat,
            'lng': ?lng,
            if (history.isNotEmpty) 'history': [for (final m in history) m.toJson()],
          },
          // StudyMatch answers within 10 s (PERF-003); allow a little more.
          options: Options(receiveTimeout: const Duration(seconds: 15)),
        ));
    return StudyMatchAnswer.fromJson(_json(r));
  }

  @override
  Future<Preferences> getPreferences() async {
    final r = await _send(() => _dio.get<dynamic>('/me/preferences'));
    return Preferences.fromJson(_json(r));
  }

  @override
  Future<Preferences> savePreferences(Preferences preferences) async {
    final r = await _send(
      () => _dio.put<dynamic>('/me/preferences', data: preferences.toJson()),
    );
    return Preferences.fromJson(_json(r));
  }

  @override
  Future<void> clearPreferences() async {
    await _send(() => _dio.delete<dynamic>('/me/preferences'));
  }

  @override
  Future<List<VenueSummary>> listFavorites() async {
    final r = await _send(() => _dio.get<dynamic>('/me/favorites'));
    return ((_json(r)['items'] as List?) ?? const [])
        .map((e) => VenueSummary.fromJson((e as Map).cast<String, dynamic>()))
        .toList();
  }

  @override
  Future<void> addFavorite(String venueId) async {
    await _send(() => _dio.put<dynamic>('/me/favorites/$venueId'));
  }

  @override
  Future<void> removeFavorite(String venueId) async {
    await _send(() => _dio.delete<dynamic>('/me/favorites/$venueId'));
  }

  @override
  Future<SearchResult> browseVenues({
    Map<String, Object> filters = const {},
  }) async {
    final query = Map<String, Object>.of(filters)..remove('maxDistance');
    final r = await _send(
      () => _dio.get<dynamic>('/venues', queryParameters: query),
    );
    return SearchResult.fromJson(_json(r));
  }

  @override
  Future<SearchResult> searchVenues({
    String? q,
    String? area,
    double? lat,
    double? lng,
    Map<String, Object> filters = const {},
  }) async {
    final r = await _send(
      () => _dio.get<dynamic>(
        '/venues/search',
        queryParameters: {
          if (q != null && q.isNotEmpty) 'q': q,
          if (area != null && area.isNotEmpty) 'area': area,
          'lat': ?lat,
          'lng': ?lng,
          ...filters,
        },
      ),
    );
    return SearchResult.fromJson(_json(r));
  }

  @override
  Future<SearchResult> nearbyVenues({
    required double lat,
    required double lng,
    Map<String, Object> filters = const {},
  }) async {
    final r = await _send(
      () => _dio.get<dynamic>(
        '/venues/nearby',
        queryParameters: {'lat': lat, 'lng': lng, ...filters},
      ),
    );
    return SearchResult.fromJson(_json(r));
  }

  @override
  Future<void> reportPresenceLocation({
    required double lat,
    required double lng,
  }) async {
    await _send(
      () => _dio.post<dynamic>(
        '/me/presence/location',
        data: {'lat': lat, 'lng': lng},
      ),
    );
  }

  @override
  Future<bool> respondToPresencePrompt({
    required String venueId,
    required bool confirmed,
  }) async {
    final response = await _send(
      () => _dio.post<dynamic>(
        '/me/presence/respond',
        data: {'venueId': venueId, 'confirmed': confirmed},
      ),
    );
    return _json(response)['accepted'] as bool? ?? false;
  }

  @override
  Future<void> registerPushInstallation(String installationId) async {
    await _send(
      () => _dio.put<dynamic>(
        '/me/push-token',
        data: {'installationId': installationId},
      ),
    );
  }

  @override
  Future<void> setPresencePromptsEnabled(bool enabled) async {
    await _send(
      () =>
          _dio.put<dynamic>('/me/presence-prompts', data: {'enabled': enabled}),
    );
  }

  @override
  Future<Map<String, dynamic>> getVenue(String venueId) async {
    final r = await _send(() => _dio.get<dynamic>('/venues/$venueId'));
    return _json(r);
  }

  @override
  Future<MyReview?> getMyReview(String venueId) async {
    final r = await _send(() => _dio.get<dynamic>('/me/reviews/$venueId'));
    final review = _json(r)['review'];
    return review is Map ? MyReview.fromJson(review.cast<String, dynamic>()) : null;
  }

  @override
  Future<MyReview> writeReview(String venueId, {required int rating, String? text}) async {
    final r = await _send(() => _dio.put<dynamic>('/venues/$venueId/review',
        data: {'rating': rating, 'text': text}));
    return MyReview.fromJson(_json(r));
  }

  @override
  Future<void> reportReview(String reviewId) async {
    await _send(() => _dio.post<dynamic>('/reviews/$reviewId/reports'));
  }

  @override
  Future<StoredSurvey> submitSurvey(String venueId, SurveyAnswers answers) async {
    final response = await _send(
      () => _dio.post<dynamic>('/venues/$venueId/surveys', data: answers.toJson()),
    );
    return StoredSurvey.fromJson(_json(response));
  }

  @override
  Future<ReceiptCode> openReceiptCode(String token) async {
    final r = await _send(
      () => _dio.post<dynamic>('/receipt-codes/${Uri.encodeComponent(token)}/scan'),
    );
    return ReceiptCode.fromJson(_json(r));
  }

  @override
  Future<StoredSurvey> submitReceiptSurvey(String token, SurveyAnswers answers) async {
    final r = await _send(
      () => _dio.post<dynamic>(
        '/receipt-codes/${Uri.encodeComponent(token)}/survey',
        data: answers.toJson(),
      ),
    );
    return StoredSurvey.fromJson(_json(r));
  }

  @override
  Future<bool> noiseSampleEligible(String venueId,
      {required double lat, required double lng}) async {
    final r = await _send(() => _dio.get<dynamic>('/venues/$venueId/noise-samples/eligibility',
        queryParameters: {'lat': lat, 'lng': lng}));
    return _json(r)['eligible'] == true;
  }

  @override
  Future<NoiseSampleResult> sendNoiseSample(
    String venueId,
    Uint8List wav, {
    required double lat,
    required double lng,
  }) async {
    // The form is built inside the request so a retry after a token refresh
    // sends a fresh one (a FormData can be sent only once).
    final r = await _send(() => _dio.post<dynamic>(
          '/venues/$venueId/noise-samples',
          data: FormData.fromMap({
            'lat': lat.toString(),
            'lng': lng.toString(),
            'audio': MultipartFile.fromBytes(wav,
                filename: 'sample.wav', contentType: DioMediaType('audio', 'wav')),
          }),
          // Dio sets "multipart/form-data; boundary=..." itself for FormData.
          options: Options(
            // The AI gets 8 s on the server (SDS 5.1), plus the upload.
            receiveTimeout: const Duration(seconds: 20),
            sendTimeout: const Duration(seconds: 20),
          ),
        ));
    return NoiseSampleResult.fromJson(_json(r));
  }

  List<Map<String, dynamic>> _list(Response<dynamic> r) => [
    for (final item in (r.data as List)) (item as Map).cast<String, dynamic>(),
  ];

  @override
  Future<PointsSummary> getPoints() async {
    final r = await _send(() => _dio.get<dynamic>('/me/points'));
    return PointsSummary.fromJson(_json(r));
  }

  @override
  Future<List<CouponOffer>> listCouponOffers() async {
    final r = await _send(() => _dio.get<dynamic>('/coupon-offers'));
    return _list(r).map(CouponOffer.fromJson).toList();
  }

  @override
  Future<Coupon> redeemCoupon(String offerId) async {
    final r = await _send(
      () => _dio.post<dynamic>('/coupon-offers/$offerId/redeem'),
    );
    return Coupon.fromJson(_json(r));
  }

  @override
  Future<List<Coupon>> listMyCoupons() async {
    final r = await _send(() => _dio.get<dynamic>('/me/coupons'));
    return _list(r).map(Coupon.fromJson).toList();
  }

  @override
  Future<Coupon> activateCoupon(String couponId) async {
    final r = await _send(
      () => _dio.post<dynamic>('/me/coupons/$couponId/activate'),
    );
    return Coupon.fromJson(_json(r));
  }

  @override
  Future<String> createSupportTicket({
    required SupportTopic topic,
    required String accountEmail,
    required String replyEmail,
    required String message,
  }) async {
    // The backend never answers 401 here (a stale token is just ignored and
    // the request counts as sent signed out), so renew an expiring token first
    // to keep "sent while signed in" right. isAuthCall: nothing here ends the
    // session.
    await _renewIfExpiring();
    final r = await _send(
      () => _dio.post<dynamic>(
        '/support/tickets',
        data: {
          'topic': topic.wire,
          'accountEmail': accountEmail,
          'replyEmail': replyEmail,
          'message': message,
        },
      ),
      isAuthCall: true,
    );
    return _json(r)['reference'] as String;
  }
}

/// When the JWT [token] expires (its `exp` claim), or null when it cannot be
/// read. Only a hint for renewing early: the backend still checks the token.
DateTime? jwtExpiry(String token) {
  final parts = token.split('.');
  if (parts.length != 3) return null;
  try {
    final payload = jsonDecode(
      utf8.decode(base64Url.decode(base64Url.normalize(parts[1]))),
    );
    final exp = payload is Map ? payload['exp'] : null;
    if (exp is! num) return null;
    return DateTime.fromMillisecondsSinceEpoch(exp.toInt() * 1000);
  } on FormatException {
    return null;
  }
}
