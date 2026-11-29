import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:studyspot/app.dart';

import '../../helpers.dart';

const token = 'Ttlxqp33Biw9KueFMBighA';

/// A phone-sized window (390 x 844 points).
void usePhone(WidgetTester tester) {
  tester.view.devicePixelRatio = 3;
  tester.view.physicalSize = const Size(390 * 3, 844 * 3);
  addTearDown(tester.view.reset);
}

/// The receipt screen runs a one-second countdown, so pumpAndSettle would wait
/// for the whole 10 minutes. Pump a few frames instead.
Future<void> pumpFrames(WidgetTester tester, [int frames = 10]) async {
  for (var i = 0; i < frames; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

/// What the OS does when the phone camera opens a receipt link: it hands the
/// app the path /receipt/{token} (app link or studyspot://open/receipt/...).
Future<void> openLink(WidgetTester tester, String location) async {
  GoRouter.of(tester.element(find.byType(Navigator).first)).go(location);
  await pumpFrames(tester);
}

Future<void> tapVisible(WidgetTester tester, Key key) async {
  await tester.ensureVisible(find.byKey(key));
  await tester.pump();
  await tester.tap(find.byKey(key));
  await tester.pump();
}

void main() {
  testWidgets('TC-M6-78 phone: the camera opens a receipt link while signed out -> sign in -> the same receipt survey with a 10-minute countdown -> send -> points (UC-09, PB-22, PB-23)', (tester) async {
    usePhone(tester);
    final w = TestWorld();
    w.api.addReceiptCode();
    await tester.pumpWidget(StudySpotApp(services: w.services));
    await tester.pumpAndSettle();

    await openLink(tester, '/receipt/$token');
    // QR-004: sign in first; the receipt is kept.
    expect(find.byKey(const Key('signin_email')), findsOneWidget);
    expect(w.api.receiptCodes[token]!.ownerEmail, isNull);
    await tester.enterText(find.byKey(const Key('signin_email')), 'dev@studyspot.test');
    await tester.enterText(find.byKey(const Key('signin_password')), 'devpass123');
    await tester.tap(find.byKey(const Key('signin_submit')));
    await pumpFrames(tester);

    // Back on the receipt: bound to this account, countdown running (USE-011).
    expect(find.byKey(const Key('receipt_venue')), findsOneWidget);
    expect(find.text('Quiet Corner Zamalek'), findsOneWidget);
    expect(w.api.receiptCodes[token]!.ownerEmail, 'dev@studyspot.test');
    final countdown = tester.widget<Text>(find.byKey(const Key('receipt_countdown'))).data!;
    expect(countdown, anyOf('10:00', '9:59'));
    expect(find.textContaining('linked to your account'), findsOneWidget);

    // Any question may be skipped (QR-011).
    await tapVisible(tester, const Key('receipt-crowd-not_crowded'));
    await tapVisible(tester, const Key('receipt-noise-quiet'));
    await tapVisible(tester, const Key('receipt_send'));
    await pumpFrames(tester);

    expect(find.byKey(const Key('receipt_done')), findsOneWidget);
    expect(find.text('You earned 30 points.'), findsOneWidget);
    expect(w.api.receiptSurveys, [
      {'token': token, 'crowd': 'not_crowded', 'noise': 'quiet'},
    ]);

    await tester.tap(find.byKey(const Key('receipt_see_points')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('rewards_balance')), findsOneWidget);
    expect(find.text('150'), findsOneWidget);
  });

  testWidgets('TC-M6-79 phone: Rewards "Have a receipt code?" opens the survey from a pasted link; a code that belongs to another account shows "no longer valid" and no form (PB-22, QR-006)', (tester) async {
    usePhone(tester);
    final w = TestWorld();
    w.api.addReceiptCode();
    final taken = w.api.addReceiptCode(token: 'Zm9vYmFyYmF6cXV4cXV1eA');
    taken.ownerEmail = 'someone@else.edu';
    taken.openedAt = DateTime.now();
    await w.services.session.signIn(
      await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'),
    );
    await tester.pumpWidget(StudySpotApp(services: w.services));
    await tester.pumpAndSettle();
    await continueAsGuest(tester);

    await tester.tap(find.byKey(const Key('nav_rewards')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('receipt_entry_card')), findsOneWidget);
    await tester.tap(find.byKey(const Key('receipt_entry_open')));
    await tester.pumpAndSettle();

    await tester.enterText(find.byKey(const Key('receipt_entry_field')), 'hello');
    await tester.tap(find.byKey(const Key('receipt_entry_submit')));
    await tester.pump();
    expect(find.text('That is not a StudySpot receipt link or code.'), findsOneWidget);

    await tester.enterText(
      find.byKey(const Key('receipt_entry_field')),
      'https://studyspot-api-x8u6.onrender.com/receipt/$token',
    );
    await tester.tap(find.byKey(const Key('receipt_entry_submit')));
    await pumpFrames(tester);
    expect(find.byKey(const Key('receipt_venue')), findsOneWidget);
    expect(w.api.receiptCodes[token]!.ownerEmail, 'dev@studyspot.test');

    await openLink(tester, '/receipt/${taken.token}');
    expect(find.byKey(const Key('receipt_closed')), findsOneWidget);
    expect(find.textContaining('another account'), findsOneWidget);
    expect(find.byKey(const Key('receipt_send')), findsNothing);
    expect(taken.ownerEmail, 'someone@else.edu');
  });
}
