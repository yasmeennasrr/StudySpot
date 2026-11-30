import '../../core/api/api_client.dart';
import '../../core/api/api_error.dart';
import '../../core/auth/session.dart';
import '../../core/models/support.dart';
import '../auth/repository.dart';

/// SUP: sends a support request from the app. Works signed in or signed out.
class SupportRepository {
  SupportRepository(this._api, this._session);

  final ApiClient _api;
  final Session _session;

  bool get signedIn => _session.isSignedIn;

  /// The signed-in account's e-mail when the session already knows it.
  String? get knownOwnEmail => _session.isSignedIn ? _session.user?.email : null;

  /// Signed in: the account's e-mail, fresh from the backend (after an app
  /// restart the session does not know it). Goes through the normal protected
  /// call, so an expired access token is renewed, and a suspension ends the
  /// session like anywhere else. Null when signed out or when it could not be
  /// loaded.
  Future<String?> loadOwnEmail() async {
    if (!_session.isSignedIn) return null;
    try {
      return (await AuthRepository(_api, _session).loadAccount()).email;
    } on ApiError {
      return null;
    }
  }

  /// Returns the request reference, e.g. SUP-4F2K9Q. When signed in, the API
  /// client renews an expiring access token first, so the request is marked
  /// as sent while signed in.
  Future<String> send({
    required SupportTopic topic,
    required String accountEmail,
    required String replyEmail,
    required String message,
  }) => _api.createSupportTicket(
    topic: topic,
    accountEmail: accountEmail,
    replyEmail: replyEmail,
    message: message,
  );
}
