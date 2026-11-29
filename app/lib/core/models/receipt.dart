/// A receipt code the signed-in student opened (PB-22, UC-09). Mirrors
/// ReceiptCodeView in contracts/openapi.yaml.
class ReceiptCode {
  const ReceiptCode({
    required this.token,
    required this.venueId,
    required this.venueName,
    required this.status,
    this.expiresAt,
  });

  final String token;
  final String venueId;
  final String venueName;

  /// unused, scanned, used or expired. Opening a code returns it as scanned.
  final String status;

  /// When the 10-minute window closes (QR-007, USE-011).
  final DateTime? expiresAt;

  /// Time left to send the survey; never negative.
  Duration remainingAt(DateTime now) {
    final end = expiresAt;
    if (end == null) return Duration.zero;
    final left = end.difference(now);
    return left.isNegative ? Duration.zero : left;
  }

  factory ReceiptCode.fromJson(Map<String, dynamic> json) => ReceiptCode(
        token: json['token'] as String,
        venueId: json['venueId'] as String,
        venueName: json['venueName'] as String,
        status: json['status'] as String,
        expiresAt: json['expiresAt'] == null
            ? null
            : DateTime.parse(json['expiresAt'] as String),
      );
}

/// 128 random bits in URL-safe base64: always 22 characters (SDS 6.6.7).
final RegExp _token = RegExp(r'^[A-Za-z0-9_-]{22}$');
final RegExp _tokenInLink = RegExp(r'receipt/([A-Za-z0-9_-]{22})(?:$|[/?#])');

bool isReceiptToken(String value) => _token.hasMatch(value);

/// The app route for a receipt code.
String receiptRoute(String token) => '/receipt/$token';

/// True for '/receipt/<token>': the place a receipt link opens.
bool isReceiptRoute(String location) {
  const prefix = '/receipt/';
  return location.startsWith(prefix) &&
      isReceiptToken(location.substring(prefix.length));
}

/// The token in whatever the student pasted or the camera gave: the bare
/// token, the printed link (https://…/receipt/<token>), the app link
/// (studyspot://open/receipt/<token>) or the web app link (…/#/receipt/<token>).
/// Null when there is none.
String? receiptTokenFrom(String input) {
  final text = input.trim();
  if (isReceiptToken(text)) return text;
  return _tokenInLink.firstMatch(text)?.group(1);
}
