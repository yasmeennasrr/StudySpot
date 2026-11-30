import '../../core/api/api_error.dart';
import '../../core/models/support.dart';
import '../../core/state/view_model.dart';
import '../auth/validators.dart';
import 'repository.dart';

/// SUP: contact support, signed in or signed out. A student whose account was
/// suspended, or who cannot sign in, writes here and gets a private link by
/// e-mail to follow the request.
class ContactSupportViewModel extends ViewModel {
  ContactSupportViewModel(
    this._repository, {
    this.topic = SupportTopic.other,
    String? accountEmail,
    this.accountEmailLocked = false,
  }) : accountEmail = accountEmail ?? '',
       replyEmail = accountEmail ?? '';

  static const maxMessageLength = 2000;
  static const _fields = {'accountEmail', 'replyEmail', 'message'};

  final SupportRepository _repository;

  SupportTopic topic;
  String accountEmail;
  String replyEmail;
  String message = '';

  /// True when the account e-mail is the signed-in student's own and cannot be
  /// changed.
  bool accountEmailLocked;

  final Map<String, String> errors = {};
  String? generalError;
  bool busy = false;

  /// True while the signed-in account is being loaded (see [loadAccount]).
  bool loading = false;

  /// The request reference once the request was sent, e.g. SUP-4F2K9Q.
  String? sentReference;

  /// Until the student edits the reply e-mail, it follows the account e-mail.
  bool _replyEdited = false;

  bool get canSubmit => !busy && !loading && sentReference == null;

  /// Signed in, but the account is not known yet (after an app restart): load
  /// it, then fill in and lock the account e-mail. Signed out, or when it
  /// cannot be loaded, the field stays as it was and can be edited.
  Future<void> loadAccount() async {
    if (accountEmailLocked || !_repository.signedIn) return;
    loading = true;
    notify();
    final own = await _repository.loadOwnEmail();
    loading = false;
    if (own != null) {
      accountEmailLocked = true;
      accountEmail = own;
      if (!_replyEdited) replyEmail = own;
      errors.remove('accountEmail');
    }
    notify();
  }

  void setTopic(SupportTopic t) {
    topic = t;
    notify();
  }

  void setAccountEmail(String v) {
    accountEmail = v;
    if (!_replyEdited) replyEmail = v;
    errors.remove('accountEmail');
    if (!_replyEdited) errors.remove('replyEmail');
    notify();
  }

  void setReplyEmail(String v) {
    _replyEdited = true;
    replyEmail = v;
    errors.remove('replyEmail');
    notify();
  }

  void setMessage(String v) {
    message = v;
    errors.remove('message');
    notify();
  }

  Future<bool> submit() async {
    if (!canSubmit) return false;
    generalError = null;
    errors.clear();
    final account = accountEmail.trim();
    final reply = replyEmail.trim();
    final text = message.trim();

    final accountError = AuthValidators.email(account);
    final replyError = AuthValidators.email(reply);
    if (accountError != null) errors['accountEmail'] = accountError;
    if (replyError != null) errors['replyEmail'] = replyError;
    if (text.isEmpty) {
      errors['message'] = 'Write a short message.';
    } else if (text.length > maxMessageLength) {
      errors['message'] = 'Use at most $maxMessageLength characters.';
    }
    if (errors.isNotEmpty) {
      notify();
      return false;
    }

    busy = true;
    notify();
    try {
      sentReference = await _repository.send(
        topic: topic,
        accountEmail: account,
        replyEmail: reply,
        message: text,
      );
      replyEmail = reply;
      return true;
    } on ApiError catch (e) {
      for (final entry in e.fieldErrors.entries) {
        if (_fields.contains(entry.key)) errors[entry.key] = entry.value;
      }
      if (errors.isEmpty) generalError = e.message;
      return false;
    } finally {
      busy = false;
      notify();
    }
  }
}
