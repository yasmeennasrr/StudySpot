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
import '../../features/auth/validators.dart';
import 'api_client.dart';
import 'api_error.dart';

/// In-memory backend for widget tests and offline work. Behaves like the
/// contract: same validation messages for the cases the screens care about.
class MockApiClient extends ApiClient {
  MockApiClient({this.delay = Duration.zero});

  final Duration delay;

  /// Registered accounts: e-mail (lower case) -> password.
  final Map<String, String> accounts = {'dev@studyspot.test': 'devpass123'};

  /// Staff roles: e-mail (lower case) -> 'admin' or 'moderator'. Others are users.
  final Map<String, String> roles = {};

  /// Suspended accounts (e-mail, lower case): sign-in answers ACCOUNT_SUSPENDED.
  final Set<String> suspendedEmails = {};

  /// Every support request sent, as the app sent it (topic as its wire value,
  /// the message trimmed like the backend stores it).
  final List<Map<String, String>> supportTickets = [];

  /// When true, a support request is refused with 429 RATE_LIMITED, as when
  /// the reply e-mail already has three unresolved requests.
  bool supportRateLimited = false;

  /// Protected calls (by method name, e.g. 'getMe') that answer 403
  /// ACCOUNT_SUSPENDED, as after a suspension during the session. Like the real
  /// client, each such answer calls [onAccountSuspended] first.
  final Set<String> suspendedCalls = {};

  void _failIfSuspended(String call) {
    if (!suspendedCalls.contains(call)) return;
    onAccountSuspended?.call();
    throw _suspended;
  }

  /// Staff Console sign-ins (M1 one sign-in), for tests.
  int staffSignInCalls = 0;
  final Map<String, String> displayNames = {'dev@studyspot.test': 'Dev User'};
  Preferences preferences = Preferences.empty;
  /// Tests may replace a venue (for example to give it a photo).
  final List<VenueSummary> venues = [
    VenueSummary(
      id: '6f1c2a10-0000-4000-8000-000000000001',
      name: 'Sample Study Café (New Cairo)',
      lat: 30.0205,
      lng: 31.4952,
      area: 'New Cairo',
      priceLevel: 2,
      wifiAvailable: true,
      outletsAvailable: true,
      studyType: 'both',
    ),
    VenueSummary(
      id: '6f1c2a10-0000-4000-8000-000000000002',
      name: 'Quiet Corner Zamalek',
      lat: 30.0626,
      lng: 31.2197,
      area: 'Zamalek',
      priceLevel: 3,
      wifiAvailable: true,
      outletsAvailable: false,
      studyType: 'individual',
    ),
  ];
  final Set<String> favoriteIds = {};

  /// PB-19: whether the student counts as being at the venue, and what the
  /// noise analysis answers. [noiseSamples] keeps the size of each upload.
  bool noiseEligible = true;
  NoiseSampleResult noiseResult = const NoiseSampleResult(
      recorded: true, level: 'quiet', message: 'Thanks! The noise level was saved.');
  final List<int> noiseSamples = [];

  /// PB-15 / PB-16: the signed-in student's reviews by venue, and the ids of
  /// reviews they reported.
  final Map<String, MyReview> myReviews = {};
  final Set<String> reportedReviewIds = {};
  final List<Map<String, Object?>> surveySubmissions = [];

  /// PB-22, PB-23: receipt codes venues printed, by token. Add one with
  /// [addReceiptCode]. The rules follow the backend: the first account to
  /// open a code owns it, it works once, within 10 minutes of that opening.
  final Map<String, MockReceiptCode> receiptCodes = {};
  final List<Map<String, Object?>> receiptSurveys = [];

  /// Points one receipt survey earns in the mock (3 answers x 10).
  int receiptSurveyPoints = 30;

  MockReceiptCode addReceiptCode({
    String token = 'Ttlxqp33Biw9KueFMBighA',
    String venueId = '6f1c2a10-0000-4000-8000-000000000002',
    String venueName = 'Quiet Corner Zamalek',
  }) =>
      receiptCodes[token] = MockReceiptCode(
        token: token,
        venueId: venueId,
        venueName: venueName,
      );

  /// PB-29: what StudyMatch answers next, and every question it was asked.
  StudyMatchAnswer? studyMatchAnswer;
  final List<({String text, double? lat, double? lng, List<StudyMatchMessage> history})>
      studyMatchQuestions = [];

  /// PB-24..PB-27: the signed-in student's points and coupons, and the offers.
  int pointsBalance = 120;
  int pointsEarnedToday = 30;
  int pointsDailyCap = 100;
  final List<CouponOffer> couponOffers = [
    const CouponOffer(
      id: 'c0a1b2c3-0000-4000-8000-000000000001',
      venueId: '6f1c2a10-0000-4000-8000-000000000002',
      venueName: 'Quiet Corner Zamalek',
      reward: 'Free Turkish coffee',
      pointCost: 30,
    ),
    const CouponOffer(
      id: 'c0a1b2c3-0000-4000-8000-000000000002',
      venueId: '6f1c2a10-0000-4000-8000-000000000001',
      venueName: 'Sample Study Café (New Cairo)',
      reward: 'Free cappuccino',
      pointCost: 80,
    ),
    const CouponOffer(
      id: 'c0a1b2c3-0000-4000-8000-000000000003',
      venueId: '6f1c2a10-0000-4000-8000-000000000002',
      venueName: 'Quiet Corner Zamalek',
      reward: 'Buy one drink, get one free',
      pointCost: 150,
    ),
  ];
  final List<Coupon> coupons = [];

  /// The mock's clock for coupon times; tests replace it to move time.
  DateTime Function() now = DateTime.now;

  /// When true, coupon e-mails "fail" (the coupon is still issued).
  bool couponEmailFails = false;
  int _couponCount = 0;

  /// Set to make the next call fail, e.g. ApiError.network.
  ApiError? failNext;

  int logoutCalls = 0;

  /// Who the last sign-in or registration was for (the mock has no real tokens).
  String? signedInEmail;

  /// Every PATCH /me body, so tests can check what the app sent.
  final List<Map<String, String>> accountUpdates = [];

  Future<void> _step() async {
    if (delay > Duration.zero) await Future<void>.delayed(delay);
    final error = failNext;
    if (error != null) {
      failNext = null;
      if (error.isUnauthenticated) onUnauthorized?.call();
      throw error;
    }
  }

  AuthTokens _tokensFor(String email) => AuthTokens(
    accessToken: 'mock-access-$email',
    expiresIn: 900,
    refreshToken: 'mock-refresh-$email',
    user: AuthUser(
      id: '00000000-0000-4000-8000-000000000001',
      email: email,
      displayName: displayNames[email] ?? email,
      role: roles[email] ?? 'user',
    ),
  );

  @override
  Future<bool> wakeUp() async {
    await _step();
    return true;
  }

  @override
  Future<AuthTokens> register({
    required String email,
    required String password,
    required String displayName,
  }) async {
    await _step();
    final key = email.trim().toLowerCase();
    if (accounts.containsKey(key)) {
      throw const ApiError(
        code: 'CONFLICT',
        statusCode: 409,
        message: 'An account with this e-mail already exists. Sign in instead.',
      );
    }
    accounts[key] = password;
    displayNames[key] = displayName;
    signedInEmail = key;
    return _tokensFor(key);
  }

  @override
  Future<AuthTokens> login({
    required String email,
    required String password,
  }) async {
    await _step();
    final key = email.trim().toLowerCase();
    if (accounts[key] != password) {
      throw const ApiError(
        code: 'UNAUTHENTICATED',
        statusCode: 401,
        message: 'E-mail or password is wrong. Please try again.',
      );
    }
    if (suspendedEmails.contains(key)) throw _suspended;
    signedInEmail = key;
    return _tokensFor(key);
  }

  static const _suspended = ApiError(
    code: 'NOT_ALLOWED',
    statusCode: 403,
    message:
        'This account has been suspended. Contact support if you think this is a mistake.',
    reason: 'ACCOUNT_SUSPENDED',
  );

  @override
  Future<String> staffSignIn({
    required String email,
    required String password,
  }) async {
    await _step();
    staffSignInCalls++;
    final key = email.trim().toLowerCase();
    if (accounts[key] != password) {
      throw const ApiError(
        code: 'UNAUTHENTICATED',
        statusCode: 401,
        message: 'E-mail or password is wrong. Please try again.',
      );
    }
    if (roles[key] == null) {
      throw const ApiError(
        code: 'NOT_ALLOWED',
        statusCode: 403,
        message: 'This account is not a staff account.',
      );
    }
    return 'mock-staff-$key';
  }

  @override
  Future<AuthTokens> refresh(String refreshToken) async {
    await _step();
    if (!refreshToken.startsWith('mock-refresh-')) {
      throw const ApiError(
        code: 'UNAUTHENTICATED',
        statusCode: 401,
        message: 'Please sign in again.',
      );
    }
    return _tokensFor(refreshToken.substring('mock-refresh-'.length));
  }

  @override
  Future<void> logout(String refreshToken) async {
    await _step();
    logoutCalls++;
  }

  String _currentEmail() {
    final email = signedInEmail;
    if (email == null) {
      onUnauthorized?.call();
      throw const ApiError(
          code: 'UNAUTHENTICATED', statusCode: 401, message: 'Please sign in to continue.');
    }
    return email;
  }

  @override
  Future<AuthUser> getMe() async {
    await _step();
    _failIfSuspended('getMe');
    return _tokensFor(_currentEmail()).user;
  }

  /// Same rules as the backend (PB-05): wrong current password is 400, not 401.
  @override
  Future<AccountUpdate> updateMe({
    String? displayName,
    String? currentPassword,
    String? newPassword,
  }) async {
    await _step();
    _failIfSuspended('updateMe');
    final email = _currentEmail();
    accountUpdates.add({
      'displayName': ?displayName,
      'currentPassword': ?currentPassword,
      'newPassword': ?newPassword,
    });
    if (newPassword != null && accounts[email] != currentPassword) {
      throw const ApiError(
        code: 'INVALID_INPUT',
        statusCode: 400,
        message: 'Your current password is not correct. Nothing was changed.',
        fieldErrors: {
          'currentPassword': 'Your current password is not correct. Nothing was changed.'
        },
      );
    }
    if (displayName != null) displayNames[email] = displayName.trim();
    if (newPassword != null) accounts[email] = newPassword;
    final user = _tokensFor(email).user;
    if (newPassword == null) return AccountUpdate(user: user);
    // A new session, so the tokens differ from the ones stored at sign-in.
    final n = accountUpdates.length;
    return AccountUpdate(
      user: user,
      tokens: AuthTokens(
        accessToken: 'mock-access-$email-$n',
        expiresIn: 900,
        refreshToken: 'mock-refresh-$email-$n',
        user: user,
      ),
    );
  }

  @override
  Future<StudyMatchAnswer> askStudyMatch(
    String text, {
    double? lat,
    double? lng,
    List<StudyMatchMessage> history = const [],
  }) async {
    await _step();
    studyMatchQuestions.add((text: text, lat: lat, lng: lng, history: history));
    return studyMatchAnswer ??
        StudyMatchAnswer(
          reply: 'Here are quiet places near you.',
          recommendations: [
            StudyMatchRecommendation(
              venue: venues.first,
              reasons: const ['Noise: Quiet (current)', 'Wi-Fi: Good (current)'],
            ),
          ],
        );
  }

  @override
  Future<Preferences> getPreferences() async {
    await _step();
    _failIfSuspended('getPreferences');
    return preferences;
  }

  @override
  Future<Preferences> savePreferences(Preferences value) async {
    await _step();
    preferences = value;
    return preferences;
  }

  @override
  Future<void> clearPreferences() async {
    await _step();
    preferences = Preferences.empty;
  }

  @override
  Future<List<VenueSummary>> listFavorites() async {
    await _step();
    return venues.where((v) => favoriteIds.contains(v.id)).toList();
  }

  @override
  Future<void> addFavorite(String venueId) async {
    await _step();
    favoriteIds.add(venueId);
  }

  @override
  Future<void> removeFavorite(String venueId) async {
    await _step();
    favoriteIds.remove(venueId);
  }

  /// Every venue call, e.g. "search q=quiet", "nearby", "browse": tests check
  /// which endpoint the screen chose (FR-009 to FR-012).
  final List<String> venueCalls = [];
  final List<({String venueId, bool confirmed})> presencePromptResponses = [];

  /// Filters sent with the last venue call.
  Map<String, Object> lastFilters = const {};

  /// Set to make venue lists come back empty / degraded.
  bool returnNoVenues = false;
  bool degradedSearch = false;

  SearchResult _result(List<VenueSummary> items) => SearchResult(
    items: returnNoVenues ? const [] : items,
    degraded: degradedSearch,
  );

  @override
  Future<SearchResult> browseVenues({
    Map<String, Object> filters = const {},
  }) async {
    venueCalls.add('browse');
    lastFilters = Map.of(filters)..remove('maxDistance');
    await _step();
    final items = List.of(venues)..sort((a, b) => a.name.compareTo(b.name));
    return _result(items);
  }

  @override
  Future<SearchResult> searchVenues({
    String? q,
    String? area,
    double? lat,
    double? lng,
    Map<String, Object> filters = const {},
  }) async {
    venueCalls.add(
      [
        'search',
        if (q != null) 'q=$q',
        if (area != null) 'area=$area',
        if (lat != null) 'point',
      ].join(' '),
    );
    lastFilters = filters;
    await _step();
    final text = (q ?? area ?? '').toLowerCase();
    return _result(
      venues
          .where(
            (v) =>
                v.name.toLowerCase().contains(text) ||
                (v.area ?? '').toLowerCase().contains(text),
          )
          .toList(),
    );
  }

  @override
  Future<SearchResult> nearbyVenues({
    required double lat,
    required double lng,
    Map<String, Object> filters = const {},
  }) async {
    venueCalls.add('nearby');
    lastFilters = filters;
    await _step();
    return _result(venues);
  }

  @override
  Future<void> reportPresenceLocation({
    required double lat,
    required double lng,
  }) async {
    await _step();
  }

  @override
  Future<bool> respondToPresencePrompt({
    required String venueId,
    required bool confirmed,
  }) async {
    await _step();
    presencePromptResponses.add((venueId: venueId, confirmed: confirmed));
    return true;
  }

  @override
  Future<void> registerPushInstallation(String installationId) async {
    await _step();
  }

  @override
  Future<void> setPresencePromptsEnabled(bool enabled) async {
    await _step();
  }

  @override
  Future<Map<String, dynamic>> getVenue(String venueId) async {
    venueCalls.add('details');
    await _step();
    final v = venues.firstWhere(
      (v) => v.id == venueId,
      orElse: () => throw const ApiError(
        code: 'NOT_FOUND',
        statusCode: 404,
        message: 'This place was not found.',
      ),
    );
    final mine = myReviews[v.id];
    return {
      'static': {
        'id': v.id,
        'name': v.name,
        'location': {'lat': v.lat, 'lng': v.lng},
        'address': v.address,
        'area': v.area,
        'photoUrl': v.photoUrl,
        'openingHours': {
          '0': [
            {'open': '08:00', 'close': '23:00'},
          ],
          '5': [
            {'open': '12:00', 'close': '02:00'},
          ],
        },
        'priceLevel': v.priceLevel,
        'wifiAvailable': v.wifiAvailable,
        'outletsAvailable': v.outletsAvailable,
        'studyType': v.studyType,
      },
      'dynamic': {
        'venueId': v.id,
        'crowd': {
          'level': 1,
          'label': 'Low',
          'status': 'current',
          'newestInputAt': DateTime.now().toUtc().toIso8601String(),
          'basedOn': ['surveys'],
          'isEstimate': true,
        },
        'noise': {
          'level': 1,
          'label': 'Quiet',
          'status': 'historical',
          'newestInputAt': null,
          'basedOn': ['historical'],
          'isEstimate': true,
        },
        'wifi': {
          'level': null,
          'label': null,
          'status': 'unavailable',
          'newestInputAt': null,
          'basedOn': <String>[],
          'isEstimate': false,
        },
      },
      'averageRating': 4.5,
      'reviewCount': 2,
      'reviews': [
        if (mine != null && !mine.hidden)
          {
            'id': mine.id,
            'rating': mine.rating,
            'text': mine.text,
            'authorDisplayName': 'Dev User',
            'createdAt': mine.createdAt.toUtc().toIso8601String(),
          },
        {
          'id': 'r1',
          'rating': 5,
          'text': 'Quiet upstairs, good Wi-Fi.',
          'authorDisplayName': 'Mona',
          'createdAt': '2026-10-20T10:00:00Z',
        },
        {
          'id': 'r2',
          'rating': 4,
          'text': null,
          'authorDisplayName': 'Omar',
          'createdAt': '2026-10-18T10:00:00Z',
        },
      ],
      'isFavorite': favoriteIds.contains(v.id),
    };
  }

  @override
  Future<MyReview?> getMyReview(String venueId) async {
    await _step();
    return myReviews[venueId];
  }

  @override
  Future<MyReview> writeReview(String venueId, {required int rating, String? text}) async {
    await _step();
    if (rating < 1 || rating > 5) {
      throw const ApiError(
          code: 'INVALID_INPUT',
          statusCode: 400,
          message: 'Please check rating: rating must be 1 to 5 stars.',
          fieldErrors: {'rating': 'rating must be 1 to 5 stars'});
    }
    final trimmed = text?.trim();
    final review = MyReview(
      id: myReviews[venueId]?.id ?? 'mine-$venueId',
      venueId: venueId,
      rating: rating,
      text: trimmed == null || trimmed.isEmpty ? null : trimmed,
      createdAt: DateTime.now(),
    );
    myReviews[venueId] = review;
    return review;
  }

  @override
  Future<void> reportReview(String reviewId) async {
    await _step();
    if (myReviews.values.any((r) => r.id == reviewId)) {
      throw const ApiError(
          code: 'NOT_ALLOWED',
          statusCode: 403,
          message: 'You cannot report your own review. Edit it instead.');
    }
    reportedReviewIds.add(reviewId);
  }

  @override
  Future<StoredSurvey> submitSurvey(String venueId, SurveyAnswers answers) async {
    await _step();
    surveySubmissions.add({'venueId': venueId, ...answers.toJson()});
    return StoredSurvey(
      id: 'survey-${surveySubmissions.length}',
      venueId: venueId,
      submittedAt: DateTime.now().toUtc(),
      pointsAwarded: 0,
      noPointsReason: 'Points are not enabled in the demo.',
    );
  }

  static const _receiptWindow = Duration(minutes: 10);

  MockReceiptCode _receipt(String token) {
    final code = receiptCodes[token];
    if (code == null) {
      throw const ApiError(
        code: 'NOT_FOUND',
        statusCode: 404,
        reason: 'RECEIPT_INVALID',
        message: 'This is not a valid StudySpot receipt code. Scan the QR code on your receipt again.',
      );
    }
    return code;
  }

  static const _receiptClaimed = ApiError(
    code: 'NOT_ALLOWED',
    statusCode: 403,
    reason: 'RECEIPT_CLAIMED',
    message: 'This receipt code is no longer valid: it was already used with another '
        'account. No points were awarded.',
  );
  static const _receiptUsed = ApiError(
    code: 'CONFLICT',
    statusCode: 409,
    reason: 'RECEIPT_USED',
    message: 'You already sent the survey for this receipt. Each receipt code works once.',
  );
  static const _receiptExpired = ApiError(
    code: 'CONFLICT',
    statusCode: 409,
    reason: 'RECEIPT_EXPIRED',
    message: 'The 10 minutes to answer this receipt survey are over, so the code has '
        'expired. No points were awarded.',
  );

  @override
  Future<ReceiptCode> openReceiptCode(String token) async {
    await _step();
    final email = _currentEmail();
    final code = _receipt(token);
    final at = now();
    if (code.ownerEmail != null && code.ownerEmail != email) throw _receiptClaimed;
    if (code.used) throw _receiptUsed;
    final opened = code.openedAt;
    if (opened != null && !at.isBefore(opened.add(_receiptWindow))) throw _receiptExpired;
    code.ownerEmail ??= email;
    code.openedAt ??= at;
    return ReceiptCode(
      token: token,
      venueId: code.venueId,
      venueName: code.venueName,
      status: 'scanned',
      expiresAt: code.openedAt!.add(_receiptWindow),
    );
  }

  @override
  Future<StoredSurvey> submitReceiptSurvey(String token, SurveyAnswers answers) async {
    await _step();
    final email = _currentEmail();
    final code = _receipt(token);
    if (!answers.hasAnswer) {
      throw const ApiError(
        code: 'INVALID_INPUT',
        statusCode: 400,
        message: 'Answer at least one survey question.',
      );
    }
    if (code.ownerEmail != null && code.ownerEmail != email) throw _receiptClaimed;
    if (code.ownerEmail == null) {
      throw const ApiError(
        code: 'CONFLICT',
        statusCode: 409,
        reason: 'RECEIPT_NOT_SCANNED',
        message: 'Open the receipt code first: scan the QR code on your receipt.',
      );
    }
    if (code.used) throw _receiptUsed;
    if (!now().isBefore(code.openedAt!.add(_receiptWindow))) throw _receiptExpired;
    code.used = true;
    receiptSurveys.add({'token': token, ...answers.toJson()});
    pointsBalance += receiptSurveyPoints;
    pointsEarnedToday += receiptSurveyPoints;
    return StoredSurvey(
      id: 'receipt-survey-${receiptSurveys.length}',
      venueId: code.venueId,
      submittedAt: now().toUtc(),
      pointsAwarded: receiptSurveyPoints,
    );
  }

  @override
  Future<bool> noiseSampleEligible(String venueId,
      {required double lat, required double lng}) async {
    await _step();
    return noiseEligible;
  }

  @override
  Future<NoiseSampleResult> sendNoiseSample(
    String venueId,
    Uint8List wav, {
    required double lat,
    required double lng,
  }) async {
    await _step();
    if (!noiseEligible) {
      throw const ApiError(
          code: 'NOT_ALLOWED',
          statusCode: 403,
          message: 'You can share a noise sample only while you are at this place.');
    }
    noiseSamples.add(wav.length);
    return noiseResult;
  }

  @override
  Future<PointsSummary> getPoints() async {
    await _step();
    return PointsSummary(
      balance: pointsBalance,
      earnedToday: pointsEarnedToday,
      dailyCap: pointsDailyCap,
      crowdPoints: 10,
      noisePoints: 10,
      wifiPoints: 10,
    );
  }

  @override
  Future<List<CouponOffer>> listCouponOffers() async {
    await _step();
    return List.of(couponOffers)..sort((a, b) => a.pointCost.compareTo(b.pointCost));
  }

  @override
  Future<Coupon> redeemCoupon(String offerId) async {
    await _step();
    final offer = couponOffers.where((o) => o.id == offerId).firstOrNull;
    if (offer == null) {
      throw const ApiError(
        code: 'NOT_FOUND',
        statusCode: 404,
        message: 'This coupon is no longer offered. Pick another one from the list.',
      );
    }
    if (pointsBalance < offer.pointCost) {
      throw ApiError(
        code: 'CONFLICT',
        statusCode: 409,
        reason: 'INSUFFICIENT_POINTS',
        message: 'You need ${offer.pointCost - pointsBalance} more points for this '
            'coupon. Your points have not changed.',
      );
    }
    pointsBalance -= offer.pointCost;
    _couponCount += 1;
    final n = _couponCount.toString().padLeft(4, '2');
    final coupon = Coupon(
      id: 'c0c0c0c0-0000-4000-8000-${_couponCount.toString().padLeft(12, '0')}',
      code: 'K7QM-$n',
      reward: offer.reward,
      venueId: offer.venueId,
      venueName: offer.venueName,
      pointCost: offer.pointCost,
      status: CouponStatus.issued,
      redeemedAt: now(),
      emailStatus: couponEmailFails ? 'pending' : 'sent',
    );
    coupons.insert(0, coupon);
    return coupon;
  }

  @override
  Future<List<Coupon>> listMyCoupons() async {
    await _step();
    final at = now();
    const order = {CouponStatus.active: 0, CouponStatus.issued: 1, CouponStatus.expired: 2};
    final list = [
      for (final c in coupons)
        c.statusAt(at) == c.status ? c : c.copyWith(status: c.statusAt(at)),
    ];
    list.sort((a, b) {
      final byStatus = order[a.status]!.compareTo(order[b.status]!);
      return byStatus != 0 ? byStatus : b.redeemedAt.compareTo(a.redeemedAt);
    });
    return list;
  }

  @override
  Future<Coupon> activateCoupon(String couponId) async {
    await _step();
    final i = coupons.indexWhere((c) => c.id == couponId);
    if (i < 0) {
      throw const ApiError(code: 'NOT_FOUND', statusCode: 404, message: 'Coupon not found.');
    }
    final at = now();
    final c = coupons[i];
    switch (c.statusAt(at)) {
      case CouponStatus.issued:
        coupons[i] = c.copyWith(
          status: CouponStatus.active,
          activatedAt: at,
          expiresAt: at.add(const Duration(minutes: 5)),
        );
        return coupons[i];
      case CouponStatus.active:
        return c; // the timer never restarts
      case CouponStatus.expired:
        coupons[i] = c.copyWith(status: CouponStatus.expired);
        throw const ApiError(
          code: 'CONFLICT',
          statusCode: 409,
          reason: 'COUPON_EXPIRED',
          message: 'This coupon has expired. A coupon can be activated only once, '
              'and its points are not refunded.',
        );
    }
  }

  @override
  Future<String> createSupportTicket({
    required SupportTopic topic,
    required String accountEmail,
    required String replyEmail,
    required String message,
  }) async {
    await _step();
    final text = message.trim();
    final fieldErrors = <String, String>{
      'accountEmail': ?AuthValidators.email(accountEmail),
      'replyEmail': ?AuthValidators.email(replyEmail),
      if (text.isEmpty || text.length > 2000)
        'message': 'Write between 1 and 2000 characters.',
    };
    if (fieldErrors.isNotEmpty) {
      throw ApiError(
        code: 'INVALID_INPUT',
        statusCode: 400,
        message: 'Please check the highlighted fields.',
        fieldErrors: fieldErrors,
      );
    }
    if (supportRateLimited) {
      throw const ApiError(
        code: 'RATE_LIMITED',
        statusCode: 429,
        message:
            'You already have open requests. Reply to one of those from the link we e-mailed you.',
      );
    }
    supportTickets.add({
      'topic': topic.wire,
      'accountEmail': accountEmail,
      'replyEmail': replyEmail,
      'message': text,
    });
    return 'SUP-MOCK${supportTickets.length.toString().padLeft(2, '0')}';
  }
}

/// A printed receipt code in [MockApiClient].
class MockReceiptCode {
  MockReceiptCode({
    required this.token,
    required this.venueId,
    required this.venueName,
  });

  final String token;
  final String venueId;
  final String venueName;

  /// Who opened it first (that account owns it), and when.
  String? ownerEmail;
  DateTime? openedAt;
  bool used = false;
}
