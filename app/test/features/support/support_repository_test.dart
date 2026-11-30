import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/api/api_error.dart';
import 'package:studyspot/core/models/support.dart';
import 'package:studyspot/features/support/repository.dart';

import '../../helpers.dart';

void main() {
  test('TC-M1-140 a support request is sent and its reference returned', () async {
    final w = TestWorld();
    final repo = SupportRepository(w.api, w.services.session);

    final first = await repo.send(
      topic: SupportTopic.accountSuspended,
      accountEmail: 'a@studyspot.test',
      replyEmail: 'b@studyspot.test',
      message: 'Please review my account.',
    );
    final second = await repo.send(
      topic: SupportTopic.other,
      accountEmail: 'a@studyspot.test',
      replyEmail: 'b@studyspot.test',
      message: 'Another question.',
    );

    expect(first, 'SUP-MOCK01');
    expect(second, 'SUP-MOCK02');
    expect(w.api.supportTickets.first, {
      'topic': 'account_suspended',
      'accountEmail': 'a@studyspot.test',
      'replyEmail': 'b@studyspot.test',
      'message': 'Please review my account.',
    });
  });

  test('TC-M1-141 an empty or over-long message is refused with a message field error', () async {
    final w = TestWorld();
    final repo = SupportRepository(w.api, w.services.session);

    for (final bad in ['', '   ', 'x' * 2001]) {
      await expectLater(
        repo.send(
          topic: SupportTopic.signIn,
          accountEmail: 'a@studyspot.test',
          replyEmail: 'a@studyspot.test',
          message: bad,
        ),
        throwsA(
          isA<ApiError>()
              .having((e) => e.code, 'code', 'INVALID_INPUT')
              .having((e) => e.fieldErrors.containsKey('message'), 'message field', isTrue),
        ),
      );
    }
    expect(w.api.supportTickets, isEmpty);

    final ok = await repo.send(
      topic: SupportTopic.signIn,
      accountEmail: 'a@studyspot.test',
      replyEmail: 'a@studyspot.test',
      message: 'x' * 2000,
    );
    expect(ok, 'SUP-MOCK01');
  });

  test('TC-M1-165 the mock checks both e-mails like the app, stores the trimmed message, '
      'and can refuse a request as rate limited', () async {
    final w = TestWorld();
    final repo = SupportRepository(w.api, w.services.session);

    await expectLater(
      repo.send(
        topic: SupportTopic.other,
        accountEmail: 'not-an-email',
        replyEmail: '',
        message: 'Hello',
      ),
      throwsA(
        isA<ApiError>()
            .having((e) => e.code, 'code', 'INVALID_INPUT')
            .having((e) => e.fieldErrors, 'fieldErrors', {
          'accountEmail': 'Enter a valid e-mail, like name@example.com.',
          'replyEmail': 'Enter your e-mail.',
        }),
      ),
    );
    expect(w.api.supportTickets, isEmpty);

    await repo.send(
      topic: SupportTopic.other,
      accountEmail: 'a@studyspot.test',
      replyEmail: 'a@studyspot.test',
      message: '  Hello there  ',
    );
    expect(w.api.supportTickets.single['message'], 'Hello there');

    w.api.supportRateLimited = true;
    await expectLater(
      repo.send(
        topic: SupportTopic.other,
        accountEmail: 'a@studyspot.test',
        replyEmail: 'a@studyspot.test',
        message: 'Again',
      ),
      throwsA(
        isA<ApiError>()
            .having((e) => e.code, 'code', 'RATE_LIMITED')
            .having((e) => e.statusCode, 'status', 429),
      ),
    );
    expect(w.api.supportTickets, hasLength(1));
  });

  test('TC-M1-142 signing in with a suspended account fails with ACCOUNT_SUSPENDED', () async {
    final w = TestWorld();
    w.api.suspendedEmails.add('dev@studyspot.test');

    await expectLater(
      w.api.login(email: 'Dev@StudySpot.test', password: 'devpass123'),
      throwsA(
        isA<ApiError>()
            .having((e) => e.reason, 'reason', 'ACCOUNT_SUSPENDED')
            .having((e) => e.statusCode, 'status', 403)
            .having((e) => e.code, 'code', 'NOT_ALLOWED'),
      ),
    );
    expect(w.api.signedInEmail, isNull);
  });

  test('TC-M1-143 unknown or missing topic values fall back to Something else', () {
    expect(SupportTopic.fromWire('sign_in'), SupportTopic.signIn);
    expect(SupportTopic.fromWire('account_suspended'), SupportTopic.accountSuspended);
    expect(SupportTopic.fromWire('nonsense'), SupportTopic.other);
    expect(SupportTopic.fromWire(null), SupportTopic.other);
    expect(SupportTopic.other.label, 'Something else');
  });
}
