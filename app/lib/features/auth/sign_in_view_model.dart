import '../../core/api/api_error.dart';
import '../../core/config.dart';
import '../../core/platform/open_url.dart';
import '../../core/state/view_model.dart';
import 'repository.dart';
import 'validators.dart';

/// PB-04 / UC-02: sign in (FR-002); wrong credentials show an error (FR-003).
class SignInViewModel extends ViewModel {
  SignInViewModel(
    this._repository, {
    this.expiredMessage,
    bool suspendedNotice = false,
  }) : suspended = suspendedNotice;

  final AuthRepository _repository;

  /// Shown when the previous session ended (SEC-009).
  final String? expiredMessage;

  String email = '';
  String password = '';
  final Map<String, String> errors = {};
  String? generalError;
  bool busy = false;

  /// True when the account is suspended: after a sign-in refused for that
  /// reason, or when the session just ended because of it. The screen then
  /// offers Contact support.
  bool suspended;

  void setEmail(String v) {
    email = v;
    if (errors.remove('email') != null) notify();
  }

  void setPassword(String v) {
    password = v;
    if (errors.remove('password') != null) notify();
  }

  Future<bool> submit() async {
    generalError = null;
    suspended = false;
    errors.clear();
    final e1 = AuthValidators.required(email, 'e-mail');
    final e2 = AuthValidators.required(password, 'password');
    if (e1 != null) errors['email'] = e1;
    if (e2 != null) errors['password'] = e2;
    if (errors.isNotEmpty) {
      notify();
      return false;
    }
    return _run(() => _repository.signIn(email: email, password: password));
  }

  /// True when the account that just signed in is staff (admin or moderator):
  /// the screen then asks where to go (M1 one sign-in).
  bool get isStaff {
    final role = _repository.currentRole;
    return role == 'admin' || role == 'moderator';
  }

  /// Lets the router leave the sign-in screen again.
  void finishStaffChoice() => _repository.finishStaffChoice();

  /// The Staff Console address on this backend (…/api/v1 -> …/console/).
  static String get consoleUrl =>
      '${AppConfig.baseUrl.replaceFirst(RegExp(r'/api/v\d+/?$'), '')}/console/';

  /// Shown when this device cannot open the console itself (Android, iOS).
  String? consoleLinkToShow;

  /// M1: signs the staff member in to the Staff Console with the password they
  /// just typed and opens it in this tab, already signed in. The token travels
  /// in the address fragment, which never reaches a server; the console removes it.
  /// False when the console could not be opened here; [consoleLinkToShow] or
  /// [generalError] says why.
  Future<bool> openStaffConsole() async {
    consoleLinkToShow = null;
    generalError = null;
    busy = true;
    notify();
    try {
      final token = await _repository.staffSignIn(email: email, password: password);
      // The web app's own address, so the console can link back to it (not on phones or in tests).
      final here = Uri.base;
      final app = here.scheme == 'https' || here.scheme == 'http'
          ? '&app=${Uri.encodeComponent(here.origin)}'
          : '';
      if (openUrlInThisTab('$consoleUrl#handoff=${Uri.encodeComponent(token)}$app')) return true;
      consoleLinkToShow = consoleUrl;
      return false;
    } on ApiError catch (e) {
      generalError = e.message;
      return false;
    } finally {
      busy = false;
      notify();
    }
  }

  Future<bool> _run(Future<void> Function() action) async {
    busy = true;
    notify();
    try {
      await action();
      return true;
    } on ApiError catch (e) {
      suspended = e.reason == 'ACCOUNT_SUSPENDED';
      generalError = e.isUnauthenticated
          ? 'E-mail or password is wrong. Please try again.'
          : e.message;
      return false;
    } finally {
      busy = false;
      notify();
    }
  }
}
