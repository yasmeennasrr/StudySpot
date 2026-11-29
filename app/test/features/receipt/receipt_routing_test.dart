import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/models/receipt.dart';
import 'package:studyspot/core/routing/router.dart';

import '../../helpers.dart';

const token = 'Ttlxqp33Biw9KueFMBighA';
const route = '/receipt/$token';
final encoded = Uri.encodeComponent(route);

void main() {
  test('TC-M6-74 the receipt token is read from the printed link, the app link, the web link or the bare code; anything else is refused (PB-22, QR-003)', () {
    for (final input in [
      token,
      '  $token  ',
      'https://studyspot-api-x8u6.onrender.com/receipt/$token',
      'http://localhost:3000/receipt/$token',
      'studyspot://open/receipt/$token',
      'https://app.studyspot.example/#/receipt/$token',
      'https://studyspot.example/receipt/$token?utm=print',
    ]) {
      expect(receiptTokenFrom(input), token, reason: input);
    }
    for (final input in [
      '',
      'hello',
      'https://studyspot.example/receipt/',
      'https://studyspot.example/receipt/${token}X',
      'https://studyspot.example/receipt/short',
      'https://studyspot.example/venues/$token',
    ]) {
      expect(receiptTokenFrom(input), isNull, reason: input);
    }
    expect(isReceiptRoute(route), isTrue);
    expect(isReceiptRoute('/receipt/'), isFalse);
    expect(isReceiptRoute('/receipt/../home'), isFalse);
    expect(receiptRoute(token), route);
  });

  test('TC-M6-75 a receipt link opened on a first launch survives the terms, permission and sign-in screens and ends on the survey (PB-22, QR-004, QR-005)', () async {
    final w = TestWorld(termsAccepted: false, locationAsked: false, presenceIntroSeen: false);

    // 1. Terms first (PRIV-011), remembering the receipt.
    expect(appRedirect(w.services, location: route), '/terms?next=$encoded');
    // The next onboarding screens keep it too.
    w.flags.termsAccepted = true;
    expect(appRedirect(w.services, location: route), '/location?next=$encoded');
    expect(appRedirect(w.services, location: '/location', next: route), isNull);
    w.flags.locationAsked = true;
    expect(appRedirect(w.services, location: route), '/presence?next=$encoded');
    w.flags.presenceIntroSeen = true;

    // 2. A receipt needs an account: sign in, then come back to the same code.
    expect(appRedirect(w.services, location: route), '/signin?from=$encoded');
    await w.services.session
        .signIn(await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'));
    expect(appRedirect(w.services, location: '/signin', from: route), route);
    expect(appRedirect(w.services, location: route), isNull);

    // A made-up target is still not accepted as an onboarding destination.
    w.flags.termsAccepted = false;
    expect(appRedirect(w.services, location: '/home', next: '/receipt/nope'), '/terms');
  });
}
