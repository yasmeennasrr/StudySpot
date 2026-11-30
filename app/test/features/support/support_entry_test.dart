import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studyspot/app.dart';
import 'package:studyspot/core/api/api_error.dart';
import 'package:studyspot/core/models/support.dart';

import '../../helpers.dart';

const _suspendedText =
    'This account has been suspended. Contact support if you think this is a mistake.';

/// SUP: the ways into Contact support (sign-in, Account, a suspension while
/// signed in). TC-M1-153..TC-M1-157.
void main() {
  late TestWorld w;

  setUp(() {
    w = TestWorld();
    w.api.accounts['ali@aucegypt.edu'] = 'alipass123';
    w.api.suspendedEmails.add('ali@aucegypt.edu');
  });

  Future<GoRouter> start(WidgetTester tester) async {
    await tester.pumpWidget(StudySpotApp(services: w.services));
    await tester.pumpAndSettle();
    await continueAsGuest(tester);
    return GoRouter.of(tester.element(find.byType(Navigator).first));
  }

  Future<void> trySignIn(WidgetTester tester, String email, String password) async {
    final router = await start(tester);
    router.go('/signin');
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('signin_email')), email);
    await tester.enterText(find.byKey(const Key('signin_password')), password);
    await tester.tap(find.byKey(const Key('signin_submit')));
    await tester.pumpAndSettle();
  }

  String accountFieldText(WidgetTester tester) =>
      tester.widget<TextField>(find.byKey(const Key('support_account_email'))).controller!.text;

  testWidgets('TC-M1-153 a suspended student goes from sign-in to Contact support', (tester) async {
    await trySignIn(tester, 'ali@aucegypt.edu', 'alipass123');
    expect(find.text(_suspendedText), findsOneWidget);

    await tester.ensureVisible(find.byKey(const Key('signin_contact_support')));
    await tester.tap(find.byKey(const Key('signin_contact_support')));
    await tester.pumpAndSettle();

    final topic = tester.widget<DropdownButton<SupportTopic>>(
      find.byKey(const Key('support_topic')),
    );
    expect(topic.value, SupportTopic.accountSuspended);
    expect(find.text('My account was suspended'), findsWidgets);
    expect(accountFieldText(tester), 'ali@aucegypt.edu');
  });

  testWidgets('TC-M1-154 a wrong password offers no suspension button; Need help is always there', (tester) async {
    await trySignIn(tester, 'ali@aucegypt.edu', 'wrong-password');
    expect(find.byKey(const Key('signin_error')), findsOneWidget);
    expect(find.byKey(const Key('signin_contact_support')), findsNothing);

    await tester.ensureVisible(find.byKey(const Key('signin_need_help')));
    await tester.tap(find.byKey(const Key('signin_need_help')));
    await tester.pumpAndSettle();
    final topic = tester.widget<DropdownButton<SupportTopic>>(
      find.byKey(const Key('support_topic')),
    );
    expect(topic.value, SupportTopic.signIn);
    expect(accountFieldText(tester), 'ali@aucegypt.edu');
  });

  testWidgets('TC-M1-155 Need help with nothing typed opens Contact support with an empty e-mail', (tester) async {
    final router = await start(tester);
    router.go('/signin');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('signin_contact_support')), findsNothing);

    await tester.ensureVisible(find.byKey(const Key('signin_need_help')));
    await tester.tap(find.byKey(const Key('signin_need_help')));
    await tester.pumpAndSettle();
    expect(accountFieldText(tester), isEmpty);
  });

  testWidgets('TC-M1-156 Account opens Contact support with the account e-mail locked', (tester) async {
    await w.services.session.signIn(
      await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'),
    );
    final router = await start(tester);
    router.go('/account');
    await tester.pumpAndSettle();

    await tester.ensureVisible(find.byKey(const Key('account_support')));
    await tester.tap(find.byKey(const Key('account_support')));
    await tester.pumpAndSettle();

    final account = tester.widget<TextField>(find.byKey(const Key('support_account_email')));
    expect(account.readOnly, isTrue);
    expect(account.controller!.text, 'dev@studyspot.test');
  });

  testWidgets('TC-M1-157 a suspension during a session, on a public screen, ends on sign-in '
      'with the notice and Contact support', (tester) async {
    final session = w.services.session;
    session.handleSuspended();
    expect(session.expiredMessage, isNull, reason: 'not signed in: nothing happens');
    expect(session.expiredBecauseSuspended, isFalse);

    await session.signIn(
      await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'),
    );
    final router = await start(tester);
    router.go('/home');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('signin_email')), findsNothing);
    var transitions = 0;
    session.addListener(() => transitions++);

    // The account is suspended now: the next two protected calls get 403
    // ACCOUNT_SUSPENDED. Explore is public, so only the suspension moves the student.
    w.api.suspendedCalls.add('getMe');
    for (var i = 0; i < 2; i++) {
      await expectLater(
        w.api.getMe(),
        throwsA(isA<ApiError>().having((e) => e.reason, 'reason', 'ACCOUNT_SUSPENDED')),
      );
    }
    expect(transitions, 1, reason: 'two refused calls end the session once');
    expect(session.isSignedIn, isFalse);
    expect(session.lastEmail, 'dev@studyspot.test');
    expect(await w.tokens.readAccessToken(), isNull);
    expect(await w.tokens.readRefreshToken(), isNull);
    await tester.pumpAndSettle();

    // Sign-in has taken the notice: shown once, with Contact support.
    expect(router.routerDelegate.currentConfiguration.uri.path, '/signin');
    expect(find.byKey(const Key('signin_email')), findsOneWidget);
    expect(find.text(_suspendedText), findsOneWidget);
    expect(session.expiredBecauseSuspended, isFalse);

    await tester.ensureVisible(find.byKey(const Key('signin_contact_support')));
    await tester.tap(find.byKey(const Key('signin_contact_support')));
    await tester.pumpAndSettle();
    expect(accountFieldText(tester), 'dev@studyspot.test');
    final topic = tester.widget<DropdownButton<SupportTopic>>(
      find.byKey(const Key('support_topic')),
    );
    expect(topic.value, SupportTopic.accountSuspended);
  });
}
