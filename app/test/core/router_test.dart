import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/routing/router.dart';

import '../helpers.dart';

void main() {
  test('TC-M5-15 visitors can browse; protected screens send them to sign-in and back', () async {
    final w = TestWorld();

    // FR-006: a visitor stays on home.
    expect(appRedirect(w.services, location: '/home'), isNull);

    // FR-007: protected screens need sign-in, remembering where to return.
    for (final route in protectedRoutes) {
      expect(appRedirect(w.services, location: route),
          '/signin?from=${Uri.encodeComponent(route)}');
    }

    // After signing in, the sign-in screen forwards to the saved place.
    await w.services.session
        .signIn(await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'));
    expect(appRedirect(w.services, location: '/signin', from: '/favorites'), '/favorites');
    expect(appRedirect(w.services, location: '/favorites'), isNull);

    // PRIV-011: nothing opens before the terms are accepted.
    w.flags.termsAccepted = false;
    expect(appRedirect(w.services, location: '/home'), '/terms');
  });

  test('TC-M1-151 the Contact support screen opens for a signed-out visitor', () {
    final w = TestWorld();

    expect(appRedirect(w.services, location: '/support'), isNull);
    expect(isProtected('/support'), isFalse);
  });

  test('TC-M1-167 after a suspension every screen but Contact support goes to sign-in, once', () async {
    final w = TestWorld();
    final session = w.services.session;
    await session.signIn(await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'));
    session.handleSuspended();

    for (final location in ['/home', '/rewards', '/venues/x', '/account', '/register']) {
      expect(appRedirect(w.services, location: location), '/signin', reason: location);
    }
    expect(appRedirect(w.services, location: '/signin'), isNull);
    expect(appRedirect(w.services, location: '/support'), isNull);

    // Onboarding still comes first.
    w.flags.termsAccepted = false;
    expect(appRedirect(w.services, location: '/home'), '/terms');
    w.flags.termsAccepted = true;

    // Once the sign-in screen has taken the notice, public screens are open again.
    session.expiredBecauseSuspended = false;
    expect(appRedirect(w.services, location: '/home'), isNull);
  });
}
