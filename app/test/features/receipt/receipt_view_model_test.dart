import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/api/api_error.dart';
import 'package:studyspot/core/api/mock_api_client.dart';
import 'package:studyspot/features/receipt/receipt_view_model.dart';

const token = 'Ttlxqp33Biw9KueFMBighA';

void main() {
  test('TC-M6-76 receipt survey: opening binds the code with a 10-minute countdown; one send with points; the code then refuses a second send, another account and the end of the window (PB-22, PB-23, QR-006..QR-008, USE-010, USE-011)', () async {
    var now = DateTime.utc(2026, 11, 28, 8);
    final api = MockApiClient()..now = () => now;
    api.addReceiptCode();
    await api.login(email: 'dev@studyspot.test', password: 'devpass123');

    final vm = ReceiptSurveyViewModel(api: api, token: token, now: () => now);
    await vm.open();
    expect(vm.stage, ReceiptStage.answering);
    expect(vm.code!.venueName, 'Quiet Corner Zamalek');
    expect(vm.remaining, const Duration(minutes: 10));
    expect(vm.remainingFraction, 1.0);

    // Nothing answered: no call, a hint (QR-011).
    expect(vm.canSend, isFalse);
    expect(await vm.send(), isNull);
    expect(vm.message, 'Answer at least one question.');
    expect(api.receiptSurveys, isEmpty);

    // Opening again (e.g. after signing in) keeps the same window.
    now = now.add(const Duration(minutes: 3));
    await vm.open();
    expect(vm.remaining, const Duration(minutes: 7));

    vm.setCrowd('not_crowded');
    vm.setWifi('good');
    vm.setWifi(null); // a tap on the chosen chip clears it
    vm.setNoise('quiet');
    expect(vm.canSend, isTrue);

    // A double tap sends once.
    final first = vm.send();
    expect(await vm.send(), isNull);
    final survey = await first;
    expect(survey!.pointsAwarded, 30);
    expect(vm.stage, ReceiptStage.done);
    expect(api.receiptSurveys, [
      {'token': token, 'crowd': 'not_crowded', 'noise': 'quiet'},
    ]);
    expect(api.pointsBalance, 150);

    // The same code again: used.
    final again = ReceiptSurveyViewModel(api: api, token: token, now: () => now);
    await again.open();
    expect(again.stage, ReceiptStage.closed);
    expect(again.reason, 'RECEIPT_USED');

    // Another account: the code belongs to someone else.
    final second = api.addReceiptCode(token: 'Zm9vYmFyYmF6cXV4cXV1eA');
    await vm.api.register(email: 'mona@aucegypt.edu', password: 'monapass1', displayName: 'Mona');
    second.ownerEmail = 'dev@studyspot.test';
    second.openedAt = now;
    final mona = ReceiptSurveyViewModel(api: api, token: second.token, now: () => now);
    await mona.open();
    expect(mona.stage, ReceiptStage.closed);
    expect(mona.reason, 'RECEIPT_CLAIMED');
    expect(mona.message, contains('another account'));
  });

  test('TC-M6-77 receipt survey edge cases: the form closes itself when the 10 minutes end, a late send is refused, a broken link is refused without a call, and a lost connection can be retried (QR-007, USE-008)', () async {
    var now = DateTime.utc(2026, 11, 28, 8);
    final api = MockApiClient()..now = () => now;
    api.addReceiptCode();
    await api.login(email: 'dev@studyspot.test', password: 'devpass123');

    final vm = ReceiptSurveyViewModel(api: api, token: token, now: () => now);
    await vm.open();
    vm.setNoise('noisy');
    now = now.add(const Duration(minutes: 9, seconds: 59));
    vm.tick();
    expect(vm.stage, ReceiptStage.answering);
    expect(vm.remaining, const Duration(seconds: 1));
    now = now.add(const Duration(seconds: 1));
    expect(vm.timeUp, isTrue);
    expect(vm.canSend, isFalse);
    vm.tick();
    expect(vm.stage, ReceiptStage.closed);
    expect(vm.reason, 'RECEIPT_EXPIRED');
    expect(api.receiptSurveys, isEmpty);

    // The backend refuses it too, even if the phone's clock is behind.
    final behind = ReceiptSurveyViewModel(api: api, token: token, now: () => now.subtract(const Duration(minutes: 5)));
    await behind.open();
    expect(behind.stage, ReceiptStage.closed);
    expect(behind.reason, 'RECEIPT_EXPIRED');

    // Not a code at all: no call.
    final broken = ReceiptSurveyViewModel(api: api, token: 'not-a-code', now: () => now);
    await broken.open();
    expect(broken.stage, ReceiptStage.closed);
    expect(broken.reason, 'RECEIPT_INVALID');

    // No connection while opening: retry works.
    api.addReceiptCode(token: 'Zm9vYmFyYmF6cXV4cXV1eA');
    final flaky = ReceiptSurveyViewModel(api: api, token: 'Zm9vYmFyYmF6cXV4cXV1eA', now: () => now);
    api.failNext = ApiError.network;
    await flaky.open();
    expect(flaky.stage, ReceiptStage.failed);
    expect(flaky.message, ApiError.network.message);
    await flaky.open();
    expect(flaky.stage, ReceiptStage.answering);

    // No connection while sending: the answers stay, the student sends again.
    flaky.setCrowd('very_crowded');
    api.failNext = ApiError.timeout;
    expect(await flaky.send(), isNull);
    expect(flaky.stage, ReceiptStage.answering);
    expect(flaky.crowd, 'very_crowded');
    expect(flaky.message, ApiError.timeout.message);
    expect((await flaky.send())!.pointsAwarded, 30);
  });
}
