import '../../core/api/api_client.dart';
import '../../core/models/support.dart';

/// SUP: sends a support request from the app. Works signed in or signed out.
class SupportRepository {
  SupportRepository(this._api);

  final ApiClient _api;

  /// Returns the request reference, e.g. SUP-4F2K9Q.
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
