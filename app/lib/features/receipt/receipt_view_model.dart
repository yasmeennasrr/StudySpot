import '../../core/api/api_client.dart';
import '../../core/api/api_error.dart';
import '../../core/models/receipt.dart';
import '../../core/models/survey.dart';
import '../../core/state/view_model.dart';

/// Where the receipt survey screen is.
enum ReceiptStage {
  /// Asking the backend to open (and, the first time, claim) the code.
  opening,

  /// The code is this student's: the form and the 10-minute countdown.
  answering,

  /// The survey is stored; [ReceiptSurveyViewModel.result] has the points.
  done,

  /// The code cannot be used by this student (used, expired, someone
  /// else's, not a code). Final: no form, no retry.
  closed,

  /// Opening failed for a reason worth retrying (no connection, timeout).
  failed,
}

/// The receipt survey (PB-22, PB-23, UC-09): open the code from its link,
/// answer crowd, noise and Wi-Fi (any may be skipped, QR-011) and send it
/// within the 10 minutes (QR-007, USE-010, USE-011).
class ReceiptSurveyViewModel extends ViewModel {
  ReceiptSurveyViewModel({
    required this.api,
    required this.token,
    DateTime Function()? now,
  }) : now = now ?? DateTime.now;

  final ApiClient api;
  final String token;

  /// The clock; tests pass a fixed one to check the countdown.
  final DateTime Function() now;

  /// Backend reasons after which this code can never be used by this student.
  static const finalReasons = {
    'RECEIPT_INVALID',
    'RECEIPT_EXPIRED',
    'RECEIPT_USED',
    'RECEIPT_CLAIMED',
    'RECEIPT_NOT_SCANNED',
    'VENUE_UNAVAILABLE',
  };

  ReceiptStage stage = ReceiptStage.opening;
  ReceiptCode? code;
  StoredSurvey? result;

  /// Why the code is closed or opening failed; or, while answering, why the
  /// last send failed (shown under the form).
  String? message;

  /// The backend's reason for [message], e.g. RECEIPT_EXPIRED.
  String? reason;

  String? crowd;
  String? noise;
  String? wifi;
  bool sending = false;

  bool get hasAnswer => crowd != null || noise != null || wifi != null;

  Duration get remaining => code?.remainingAt(now()) ?? Duration.zero;

  /// The window closed on the phone's clock; the backend refuses it too.
  bool get timeUp => stage == ReceiptStage.answering && remaining == Duration.zero;

  /// 1.0 when just opened, 0.0 when the time is up.
  double get remainingFraction =>
      (remaining.inMilliseconds / const Duration(minutes: 10).inMilliseconds).clamp(0.0, 1.0);

  bool get canSend => stage == ReceiptStage.answering && hasAnswer && !sending && !timeUp;

  /// Opens the code. Safe to call again (e.g. after signing in, or a retry):
  /// the same student gets the same window back.
  Future<void> open() async {
    stage = ReceiptStage.opening;
    message = null;
    reason = null;
    notify();
    if (!isReceiptToken(token)) {
      _close(
        'This is not a valid StudySpot receipt code. Scan the QR code on your receipt again.',
        'RECEIPT_INVALID',
      );
      return;
    }
    try {
      code = await api.openReceiptCode(token);
      stage = ReceiptStage.answering;
    } on ApiError catch (e) {
      if (finalReasons.contains(e.reason) ||
          e.code == 'NOT_ALLOWED' ||
          e.code == 'NOT_FOUND') {
        _close(e.message, e.reason);
      } else {
        stage = ReceiptStage.failed;
        message = e.message;
        reason = e.reason;
      }
    }
    notify();
  }

  void setCrowd(String? value) => _set(() => crowd = value);
  void setNoise(String? value) => _set(() => noise = value);
  void setWifi(String? value) => _set(() => wifi = value);

  void _set(void Function() change) {
    change();
    if (stage == ReceiptStage.answering) message = null;
    notify();
  }

  /// Sends the answers once. A second tap while sending does nothing.
  Future<StoredSurvey?> send() async {
    if (sending || stage != ReceiptStage.answering) return null;
    if (timeUp) {
      _close(
        'The 10 minutes to answer this receipt survey are over, so the code has expired. '
        'No points were awarded.',
        'RECEIPT_EXPIRED',
      );
      notify();
      return null;
    }
    if (!hasAnswer) {
      message = 'Answer at least one question.';
      notify();
      return null;
    }
    sending = true;
    message = null;
    notify();
    try {
      result = await api.submitReceiptSurvey(
        token,
        SurveyAnswers(crowd: crowd, noise: noise, wifi: wifi),
      );
      stage = ReceiptStage.done;
      return result;
    } on ApiError catch (e) {
      if (finalReasons.contains(e.reason) || e.code == 'NOT_ALLOWED') {
        _close(e.message, e.reason);
      } else {
        // Validation, connection or server trouble: keep the answers, try again.
        message = e.message;
        reason = e.reason;
      }
      return null;
    } finally {
      sending = false;
      notify();
    }
  }

  /// Called every second by the screen while the countdown runs. When the
  /// 10 minutes end, the form closes by itself (QR-007).
  void tick() {
    if (timeUp && !sending) {
      _close(
        'The 10 minutes to answer this receipt survey are over, so the code has expired. '
        'No points were awarded.',
        'RECEIPT_EXPIRED',
      );
    }
    notify();
  }

  void _close(String text, String? why) {
    stage = ReceiptStage.closed;
    message = text;
    reason = why;
  }
}
