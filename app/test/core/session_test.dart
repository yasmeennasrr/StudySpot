import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/models/auth.dart';

import '../helpers.dart';

const _user = AuthUser(
  id: '00000000-0000-4000-8000-000000000001',
  email: 'dev@studyspot.test',
  displayName: 'Dev User',
  role: 'user',
);

void main() {
  test('TC-M1-166 signing out or an ended session forgets the last e-mail and the suspension; '
      'a suspension keeps the e-mail even when the user was never loaded', () async {
    final w = TestWorld();
    final session = w.services.session;
    Future<void> signIn() async => session.signIn(
          await w.api.login(email: 'dev@studyspot.test', password: 'devpass123'),
        );

    // Sign out after a suspension notice that was never shown.
    await signIn();
    expect(session.lastEmail, 'dev@studyspot.test', reason: 'a known user is remembered');
    session.handleSuspended();
    expect(session.expiredBecauseSuspended, isTrue);
    await signIn();
    await session.signOut();
    expect(session.lastEmail, isNull);
    expect(session.expiredBecauseSuspended, isFalse);

    // An ended session (401) forgets them too.
    await signIn();
    session.expiredBecauseSuspended = true;
    session.handleExpired();
    expect(session.isSignedIn, isFalse);
    expect(session.lastEmail, isNull);
    expect(session.expiredBecauseSuspended, isFalse);
    expect(session.expiredMessage, contains('sign in again'));

    // After a restart the user is unknown; once it is loaded, a suspension keeps its e-mail.
    await w.tokens.save(accessToken: 'a', refreshToken: 'r');
    await session.restore();
    expect(session.user, isNull);
    session.user = _user;
    session.user = null;
    session.handleSuspended();
    expect(session.lastEmail, 'dev@studyspot.test');
    expect(session.expiredBecauseSuspended, isTrue);
    expect(await w.tokens.readAccessToken(), isNull);
  });
}
