import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studyspot/app.dart';
import 'package:studyspot/core/api/api_error.dart';
import 'package:studyspot/core/models/support.dart';
import 'package:studyspot/features/support/contact_support_view_model.dart';
import 'package:studyspot/features/support/repository.dart';

import '../../helpers.dart';

/// SUP: the Contact support screen. TC-M1-145..TC-M1-150, TC-M1-158..TC-M1-161.
void main() {
  late TestWorld w;
  late ContactSupportViewModel vm;

  setUp(() {
    w = TestWorld();
    vm = ContactSupportViewModel(SupportRepository(w.api, w.services.session));
  });

  test('TC-M1-145 the reply e-mail follows the account e-mail until it is edited', () {
    vm.setAccountEmail('a@x.com');
    expect(vm.replyEmail, 'a@x.com');

    vm.setReplyEmail('real@gmail.com');
    vm.setAccountEmail('b@x.com');
    expect(vm.accountEmail, 'b@x.com');
    expect(vm.replyEmail, 'real@gmail.com');
  });

  test('TC-M1-146 an invalid reply e-mail or an empty message is not sent', () async {
    vm.setAccountEmail('a@x.com');
    vm.setReplyEmail('not-an-email');
    vm.setMessage('Please help.');
    expect(await vm.submit(), isFalse);
    expect(vm.errors['replyEmail'], isNotNull);
    expect(vm.errors.containsKey('accountEmail'), isFalse);

    vm.setReplyEmail('real@gmail.com');
    vm.setMessage('   ');
    expect(await vm.submit(), isFalse);
    expect(vm.errors['message'], isNotNull);
    expect(vm.errors.containsKey('replyEmail'), isFalse);
    expect(w.api.supportTickets, isEmpty);
  });

  test('TC-M1-147 a sent request gets its reference; a refused one shows the server message', () async {
    vm.setTopic(SupportTopic.signIn);
    vm.setAccountEmail('  a@x.com ');
    vm.setMessage('  I cannot sign in.  ');
    expect(await vm.submit(), isTrue);
    expect(vm.sentReference, 'SUP-MOCK01');
    expect(vm.busy, isFalse);
    expect(w.api.supportTickets.single, {
      'topic': 'sign_in',
      'accountEmail': 'a@x.com',
      'replyEmail': 'a@x.com',
      'message': 'I cannot sign in.',
    });

    final limited = ContactSupportViewModel(
      SupportRepository(w.api, w.services.session),
      accountEmail: 'a@x.com',
    );
    w.api.failNext = const ApiError(
      code: 'RATE_LIMITED',
      statusCode: 429,
      message: 'Too many requests. Try again later.',
    );
    limited.setMessage('Hello');
    expect(await limited.submit(), isFalse);
    expect(limited.generalError, 'Too many requests. Try again later.');
    expect(limited.sentReference, isNull);
  });

  Future<GoRouter> openSupport(WidgetTester tester, String location) async {
    await tester.pumpWidget(StudySpotApp(services: w.services));
    await tester.pumpAndSettle();
    await continueAsGuest(tester);
    final router = GoRouter.of(tester.element(find.byType(Navigator).first));
    router.go(location);
    await tester.pumpAndSettle();
    return router;
  }

  testWidgets('TC-M1-148 a signed-out student sends a support request', (tester) async {
    await openSupport(tester, '/support?topic=account_suspended&email=ali@aucegypt.edu');

    final topic = tester.widget<DropdownButton<SupportTopic>>(
      find.byKey(const Key('support_topic')),
    );
    expect(topic.value, SupportTopic.accountSuspended);
    expect(find.text('My account was suspended'), findsWidgets);
    expect(tester.widget<TextField>(find.byKey(const Key('support_account_email'))).controller!.text,
        'ali@aucegypt.edu');
    expect(tester.widget<TextField>(find.byKey(const Key('support_reply_email'))).controller!.text,
        'ali@aucegypt.edu');
    expect(find.text("We'll send a private link here. Use an inbox you can open."), findsOneWidget);

    await tester.enterText(find.byKey(const Key('support_reply_email')), 'ali@gmail.com');
    await tester.enterText(find.byKey(const Key('support_message')), 'Please review my account.');
    await tester.pump();
    expect(find.text('25/2000'), findsOneWidget);

    await tester.ensureVisible(find.byKey(const Key('support_send')));
    await tester.tap(find.byKey(const Key('support_send')));
    await tester.pumpAndSettle();

    expect(
      find.text('Request SUP-MOCK01 sent. Check ali@gmail.com for a link to follow your request.'),
      findsOneWidget,
    );
    expect(w.api.supportTickets.single['replyEmail'], 'ali@gmail.com');
    expect(w.api.supportTickets.single['accountEmail'], 'ali@aucegypt.edu');
  });

  testWidgets('TC-M1-149 a signed-in student cannot change the account e-mail', (tester) async {
    await w.services.session.signIn(
      await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'),
    );
    await openSupport(tester, '/support?email=someone@else.com');

    final account = tester.widget<TextField>(find.byKey(const Key('support_account_email')));
    expect(account.readOnly, isTrue);
    expect(account.controller!.text, 'dev@studyspot.test');
  });

  testWidgets('TC-M1-158 typing the account e-mail fills the reply e-mail field', (tester) async {
    await openSupport(tester, '/support');

    await tester.enterText(find.byKey(const Key('support_account_email')), 'ali@aucegypt.edu');
    await tester.pump();
    expect(tester.widget<TextField>(find.byKey(const Key('support_reply_email'))).controller!.text,
        'ali@aucegypt.edu');
  });

  test('TC-M1-159 server field errors show on their field; unknown ones become the general error', () async {
    vm
      ..setAccountEmail('a@x.com')
      ..setMessage('Hello');
    w.api.failNext = const ApiError(
      code: 'INVALID_INPUT',
      statusCode: 400,
      message: 'Please check the highlighted fields.',
      fieldErrors: {'message': 'Write between 1 and 2000 characters.'},
    );
    expect(await vm.submit(), isFalse);
    expect(vm.errors['message'], 'Write between 1 and 2000 characters.');
    expect(vm.generalError, isNull);

    w.api.failNext = const ApiError(
      code: 'INVALID_INPUT',
      statusCode: 400,
      message: 'Please check the highlighted fields.',
      fieldErrors: {'topic': 'Unknown topic.'},
    );
    expect(await vm.submit(), isFalse);
    expect(vm.errors, isEmpty);
    expect(vm.generalError, 'Please check the highlighted fields.');
  });

  test('TC-M1-160 a second submit while the first is running sends nothing more', () async {
    vm
      ..setAccountEmail('a@x.com')
      ..setMessage('Hello');
    final first = vm.submit();
    final second = await vm.submit();
    expect(second, isFalse);
    expect(await first, isTrue);
    expect(w.api.supportTickets, hasLength(1));
  });

  testWidgets('TC-M1-161 signed in after a restart (no user yet): the account is loaded, '
      'then its e-mail is locked and prefilled', (tester) async {
    // After a restart only the tokens are known; the backend still knows whose they are.
    await w.tokens.save(accessToken: 'access', refreshToken: 'refresh');
    await w.services.session.restore();
    w.api.signedInEmail = 'dev@studyspot.test';
    expect(w.services.session.isSignedIn, isTrue);
    expect(w.services.session.user, isNull);

    // The view model shows a loading state, and Send waits, until the account is there.
    final loading = ContactSupportViewModel(SupportRepository(w.api, w.services.session));
    final load = loading.loadAccount();
    expect(loading.loading, isTrue);
    expect(loading.canSubmit, isFalse);
    await load;
    expect(loading.loading, isFalse);
    expect(loading.accountEmailLocked, isTrue);
    expect(loading.accountEmail, 'dev@studyspot.test');
    expect(loading.replyEmail, 'dev@studyspot.test');
    loading.dispose();

    // On the screen: the e-mail from the link is replaced by the account's own, locked.
    w.services.session.user = null;
    await openSupport(tester, '/support?email=ali@aucegypt.edu');
    expect(find.byKey(const Key('support_loading')), findsNothing);
    final account = tester.widget<TextField>(find.byKey(const Key('support_account_email')));
    expect(account.readOnly, isTrue);
    expect(account.controller!.text, 'dev@studyspot.test');
    expect(w.services.session.user?.email, 'dev@studyspot.test');
    expect(w.services.session.lastEmail, 'dev@studyspot.test');

    // Signed out, nothing is loaded and the field stays editable.
    final signedOut = TestWorld();
    final guest = ContactSupportViewModel(
      SupportRepository(signedOut.api, signedOut.services.session),
      accountEmail: 'ali@aucegypt.edu',
    );
    await guest.loadAccount();
    expect(guest.accountEmailLocked, isFalse);
    expect(guest.accountEmail, 'ali@aucegypt.edu');
  });

  testWidgets('TC-M1-150 Done after sending returns to sign-in when signed out', (tester) async {
    await openSupport(tester, '/support');

    await tester.enterText(find.byKey(const Key('support_account_email')), 'ali@aucegypt.edu');
    await tester.enterText(find.byKey(const Key('support_message')), 'Help');
    await tester.ensureVisible(find.byKey(const Key('support_send')));
    await tester.tap(find.byKey(const Key('support_send')));
    await tester.pumpAndSettle();
    expect(find.textContaining('SUP-MOCK01'), findsOneWidget);

    await tester.tap(find.byKey(const Key('support_done')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('signin_email')), findsOneWidget);
  });
}
