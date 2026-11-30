import '../api/api_client.dart';
import '../api/api_error.dart';
import '../models/auth.dart';
import '../state/view_model.dart';
import 'token_store.dart';

/// Who is signed in. The router listens to it: when the session ends, every
/// protected screen sends the user to sign-in (FR-004, FR-007, SEC-009).
class Session extends ViewModel {
  Session({required this.api, required this.tokens}) {
    api.onUnauthorized = handleExpired;
    api.onAccountSuspended = handleSuspended;
  }

  final ApiClient api;
  final TokenStore tokens;

  bool _signedIn = false;
  AuthUser? _user;

  /// The signed-in account, when known. After an app restart it is null until
  /// something loads it (AuthRepository.loadAccount). Setting a user also
  /// remembers its e-mail in [lastEmail].
  AuthUser? get user => _user;
  set user(AuthUser? value) {
    _user = value;
    if (value != null) lastEmail = value.email;
  }

  /// Shown once on the sign-in screen after the backend ended the session.
  String? expiredMessage;

  /// True when [expiredMessage] is there because the account was suspended, so
  /// the sign-in screen can offer Contact support. While it is true the router
  /// sends the student to sign-in from any screen but Contact support. Reset by
  /// the sign-in screen (which takes it), [signIn], [signOut] and [handleExpired].
  bool expiredBecauseSuspended = false;

  /// The e-mail of the account last known in this session. A suspension keeps
  /// it, so Contact support can be prefilled after the session is gone. Cleared
  /// by [signOut] and [handleExpired].
  String? lastEmail;

  /// M1 one sign-in: true while a staff member who just signed in chooses
  /// between the app and the Staff Console, so the router keeps them on the
  /// sign-in screen until they have chosen. Never stored.
  bool staffChoicePending = false;

  bool get isSignedIn => _signedIn;

  /// At start-up: signed in if a token is stored from last time.
  Future<void> restore() async {
    _signedIn = await tokens.readAccessToken() != null;
    notify();
  }

  Future<void> signIn(AuthTokens result) async {
    await tokens.save(
        accessToken: result.accessToken, refreshToken: result.refreshToken);
    _signedIn = true;
    expiredMessage = null;
    expiredBecauseSuspended = false;
    user = result.user;
    notify();
  }

  /// PB-05: the account was edited. After a password change the backend signed
  /// out every session and sent new tokens, which replace the stored ones.
  Future<void> accountUpdated(AccountUpdate update) async {
    final fresh = update.tokens;
    if (fresh != null) {
      await tokens.save(
          accessToken: fresh.accessToken, refreshToken: fresh.refreshToken);
    }
    user = update.user;
    notify();
  }

  /// FR-004: tell the backend, then forget the tokens on this phone. The local
  /// sign-out happens even if the backend can't be reached.
  Future<void> signOut() async {
    final refresh = await tokens.readRefreshToken();
    if (refresh != null && refresh.isNotEmpty) {
      try {
        await api.logout(refresh);
      } on ApiError {
        // Still sign out locally.
      }
    }
    await tokens.clear();
    user = null;
    _signedIn = false;
    lastEmail = null;
    expiredBecauseSuspended = false;
    notify();
  }

  /// The backend answered 401 (token expired after inactivity, SEC-009).
  void handleExpired() {
    if (!_signedIn) return;
    tokens.clear();
    user = null;
    _signedIn = false;
    lastEmail = null;
    expiredBecauseSuspended = false;
    expiredMessage = 'Your session has ended. Please sign in again.';
    notify();
  }

  /// The backend answered 403 ACCOUNT_SUSPENDED to a signed-in call: the
  /// account was suspended during the session. Signs out like [handleExpired],
  /// but keeps the e-mail and says why. Does nothing when nobody is signed in,
  /// so several calls refused at once end the session only once.
  void handleSuspended() {
    if (!_signedIn) return;
    lastEmail = user?.email ?? lastEmail;
    tokens.clear();
    user = null;
    _signedIn = false;
    expiredMessage =
        'This account has been suspended. Contact support if you think this is a mistake.';
    expiredBecauseSuspended = true;
    notify();
  }
}
