import 'dart:typed_data';

import '../models/auth.dart';
import '../models/noise.dart';
import '../models/preferences.dart';
import '../models/receipt.dart';
import '../models/rewards.dart';
import '../models/studymatch.dart';
import '../models/support.dart';
import '../models/review.dart';
import '../models/survey.dart';
import '../models/venue.dart';

/// Everything the app asks the backend (contracts/openapi.yaml).
///
/// Screens never call HTTP directly: they go through a repository that uses
/// this interface. Two implementations exist:
///  - [DioApiClient] talks to the real backend.
///  - [MockApiClient] answers from memory, for tests and offline work.
/// Swapping one for the other changes no screen (Strategy / Repository, SDS 8).
abstract class ApiClient {
  /// Called when the session is over: a 401 that a token refresh could not
  /// fix, e.g. after 14 days without use (SEC-009).
  void Function()? onUnauthorized;

  /// Called when a protected call fails because the account was suspended
  /// (403, ApiError.reason ACCOUNT_SUSPENDED). The app signs the user out and
  /// points them to support.
  void Function()? onAccountSuspended;

  /// GET /health. Waits long enough for the free server to wake up.
  Future<bool> wakeUp();

  // Accounts (PB-03, PB-04)
  Future<AuthTokens> register({
    required String email,
    required String password,
    required String displayName,
  });
  Future<AuthTokens> login({required String email, required String password});

  /// POST /staff/session (PB-32): checks the password again and the staff role,
  /// and returns a 15-minute Staff Console token. M1: lets an administrator or
  /// moderator go from the app's sign-in to the console without a second sign-in.
  /// A student account gets 403.
  Future<String> staffSignIn({required String email, required String password});

  /// Swaps a refresh token for new tokens; the old refresh token stops working.
  Future<AuthTokens> refresh(String refreshToken);
  Future<void> logout(String refreshToken);

  // Account (PB-05, FR-005)
  /// GET /me: the signed-in user's account.
  Future<AuthUser> getMe();

  /// PATCH /me: send only what changes. A new password needs the current one.
  Future<AccountUpdate> updateMe({
    String? displayName,
    String? currentPassword,
    String? newPassword,
  });

  // Preferences (PB-13)
  Future<Preferences> getPreferences();
  Future<Preferences> savePreferences(Preferences preferences);
  Future<void> clearPreferences();

  // Favorites (PB-14)
  Future<List<VenueSummary>> listFavorites();
  Future<void> addFavorite(String venueId);
  Future<void> removeFavorite(String venueId);

  // Venues (M6: PB-07 to PB-11)
  /// GET /venues: every venue A to Z (no name, area or location needed).
  /// `maxDistance` is ignored here; it needs a location.
  Future<SearchResult> browseVenues({Map<String, Object> filters = const {}});

  /// [filters] uses the query names in the spec: noise, wifi, crowd, outlets,
  /// maxPrice, openNow, maxDistance, studyType, radius, limit.
  Future<SearchResult> searchVenues({
    String? q,
    String? area,
    double? lat,
    double? lng,
    Map<String, Object> filters = const {},
  });
  Future<SearchResult> nearbyVenues({
    required double lat,
    required double lng,
    Map<String, Object> filters = const {},
  });

  /// POST /me/presence/location: transient sample from an opted-in user.
  Future<void> reportPresenceLocation({
    required double lat,
    required double lng,
  });

  Future<bool> respondToPresencePrompt({
    required String venueId,
    required bool confirmed,
  });

  Future<void> registerPushInstallation(String installationId);

  Future<void> setPresencePromptsEnabled(bool enabled);

  /// VenueDetails as raw JSON; M6 models it for the details screen.
  Future<Map<String, dynamic>> getVenue(String venueId);

  // Reviews (M4: PB-15, PB-16)
  /// The signed-in student's review of a venue, or null if they have none.
  Future<MyReview?> getMyReview(String venueId);

  /// Writes or replaces the signed-in student's review (one per venue).
  Future<MyReview> writeReview(String venueId, {required int rating, String? text});

  /// Reports someone else's review to the moderators. Safe to repeat.
  Future<void> reportReview(String reviewId);

  // Surveys (PB-17)
  /// Submit at least one optional crowd, noise, or Wi-Fi answer for a venue.
  Future<StoredSurvey> submitSurvey(String venueId, SurveyAnswers answers);

  // Receipt surveys (M6: PB-22, PB-23, UC-09)
  /// POST /receipt-codes/{token}/scan: opens the survey of a scanned receipt.
  /// The first account to open a code owns it and gets 10 minutes; the same
  /// account may open it again. Failures carry ApiError.reason:
  /// RECEIPT_INVALID, RECEIPT_EXPIRED, RECEIPT_USED, RECEIPT_CLAIMED,
  /// VENUE_UNAVAILABLE.
  Future<ReceiptCode> openReceiptCode(String token);

  /// POST /receipt-codes/{token}/survey: once, by the owner, within the
  /// 10 minutes. Points are awarded by the backend (pointsAwarded).
  Future<StoredSurvey> submitReceiptSurvey(String token, SurveyAnswers answers);

  // StudyMatch (M2: PB-29, UC-05)
  /// POST /studymatch. Send [lat]/[lng] only when location is granted (AI-003).
  /// [history]: up to 3 earlier question/answer pairs, oldest first, for follow-ups.
  Future<StudyMatchAnswer> askStudyMatch(
    String text, {
    double? lat,
    double? lng,
    List<StudyMatchMessage> history = const [],
  });

  // Noise sampling (M1: PB-19, UC-11)
  /// True when the signed-in student is at this venue now, so the app may offer
  /// a noise sample (SEN-009).
  Future<bool> noiseSampleEligible(String venueId, {required double lat, required double lng});

  /// Sends a 7-second WAV snippet held in memory. The backend keeps only the
  /// noise level (PRIV-001, SEN-007).
  Future<NoiseSampleResult> sendNoiseSample(
    String venueId,
    Uint8List wav, {
    required double lat,
    required double lng,
  });

  // Rewards (M6: PB-24 to PB-27)
  /// GET /me/points: balance and today's progress towards the daily cap.
  Future<PointsSummary> getPoints();

  /// GET /coupon-offers: open to guests too, cheapest first.
  Future<List<CouponOffer>> listCouponOffers();

  /// POST /coupon-offers/{id}/redeem. Not enough points: ApiError with
  /// reason INSUFFICIENT_POINTS (409), and the balance is unchanged.
  Future<Coupon> redeemCoupon(String offerId);

  /// GET /me/coupons: issued, active and expired; the running one first.
  Future<List<Coupon>> listMyCoupons();

  /// POST /me/coupons/{id}/activate: starts the 5-minute countdown once.
  /// After the 5 minutes: ApiError with reason COUPON_EXPIRED (409).
  Future<Coupon> activateCoupon(String couponId);

  // Support (SUP)
  /// POST /support/tickets: open to guests; a signed-in access token, when
  /// there is one, marks the request as sent while signed in. Returns the
  /// reference. Failures: INVALID_INPUT (fieldErrors), RATE_LIMITED (429).
  Future<String> createSupportTicket({
    required SupportTopic topic,
    required String accountEmail,
    required String replyEmail,
    required String message,
  });
}
