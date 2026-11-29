import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studyspot/app.dart';
import 'package:studyspot/core/platform/open_url.dart';

import '../../helpers.dart';

/// M1 one sign-in: staff sign in in the app and choose the app or the Staff
/// Console; the console opens already signed in. TC-M1-101..TC-M1-104.
void main() {
  late TestWorld w;
  late List<String> opened;
  late bool canOpen;

  setUp(() {
    w = TestWorld();
    w.api.accounts['admin@studyspot.test'] = 'adminpass123';
    w.api.roles['admin@studyspot.test'] = 'admin';
    w.api.accounts['mod@studyspot.test'] = 'modpass123';
    w.api.roles['mod@studyspot.test'] = 'moderator';
    opened = [];
    canOpen = true;
    openUrlInThisTab = (url) {
      opened.add(url);
      return canOpen;
    };
  });

  tearDown(() => openUrlInThisTab = platformOpenUrlInThisTab);

  Future<void> signIn(WidgetTester tester, String email, String password) async {
    await tester.pumpWidget(StudySpotApp(services: w.services));
    await tester.pumpAndSettle();
    await continueAsGuest(tester);
    GoRouter.of(tester.element(find.byType(Navigator).first)).go('/signin');
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('signin_email')), email);
    await tester.enterText(find.byKey(const Key('signin_password')), password);
    await tester.tap(find.byKey(const Key('signin_submit')));
    await tester.pumpAndSettle();
  }

  testWidgets('TC-M1-101 an administrator chooses the Staff Console: it opens signed in, with no second sign-in', (tester) async {
    await signIn(tester, 'admin@studyspot.test', 'adminpass123');

    expect(find.byKey(const Key('staff_choice')), findsOneWidget);
    await tester.tap(find.byKey(const Key('staff_choice_console')));
    await tester.pumpAndSettle();

    expect(w.api.staffSignInCalls, 1);
    expect(opened, hasLength(1));
    expect(opened.single, endsWith('/console/#handoff=mock-staff-admin%40studyspot.test'));
    expect(w.services.session.staffChoicePending, isFalse);
  });

  testWidgets('TC-M1-102 staff who continue to the app land on Explore; no console sign-in happens', (tester) async {
    await signIn(tester, 'mod@studyspot.test', 'modpass123');

    expect(find.byKey(const Key('staff_choice')), findsOneWidget);
    await tester.tap(find.byKey(const Key('staff_choice_app')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('staff_choice')), findsNothing);
    expect(find.byKey(const Key('search_field')), findsOneWidget);
    expect(w.services.session.isSignedIn, isTrue);
    expect(w.api.staffSignInCalls, 0);
    expect(opened, isEmpty);
  });

  testWidgets('TC-M1-103 a student signs in straight to the app with no choice', (tester) async {
    await signIn(tester, 'dev@studyspot.test', 'devpass123');

    expect(find.byKey(const Key('staff_choice')), findsNothing);
    expect(find.byKey(const Key('search_field')), findsOneWidget);
    expect(w.api.staffSignInCalls, 0);
  });

  testWidgets('TC-M1-104 on a phone that cannot open the console, the app shows its address and continues', (tester) async {
    canOpen = false;
    await signIn(tester, 'admin@studyspot.test', 'adminpass123');
    await tester.tap(find.byKey(const Key('staff_choice_console')));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('staff_console_message')), findsOneWidget);
    expect(find.textContaining('/console/'), findsOneWidget);
    expect(find.byKey(const Key('search_field')), findsOneWidget);
    await tester.pump(const Duration(seconds: 9));
    await tester.pumpAndSettle();
  });
}
