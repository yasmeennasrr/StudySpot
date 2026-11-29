import 'dart:async';

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/services.dart';
import '../../core/widgets/back_or_home_button.dart';
import '../../core/widgets/view_model_builder.dart';
import '../rewards/rewards_format.dart';
import '../surveys/survey_section.dart';
import 'receipt_view_model.dart';

/// The receipt survey (PB-22, PB-23, UC-09). The phone camera opens the
/// receipt link, the app opens here (after sign-in if needed: the router
/// keeps this place, PB-22), the code is bound to the student and a
/// 10-minute countdown runs on one screen (USE-010, USE-011).
class ReceiptSurveyView extends StatefulWidget {
  const ReceiptSurveyView({super.key, required this.token, this.now});

  final String token;

  /// The clock; tests pass a fixed one.
  final DateTime Function()? now;

  @override
  State<ReceiptSurveyView> createState() => _ReceiptSurveyViewState();
}

class _ReceiptSurveyViewState extends State<ReceiptSurveyView> {
  Timer? _ticker;
  ReceiptSurveyViewModel? _vm;

  /// Ticks once a second while the countdown runs.
  void _syncTicker() {
    final running = _vm?.stage == ReceiptStage.answering && !(_vm?.timeUp ?? true);
    if (running && _ticker == null) {
      _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
        final vm = _vm;
        if (vm == null || vm.isDisposed) return;
        vm.tick();
        if (vm.stage != ReceiptStage.answering || vm.timeUp) _stopTicker();
      });
    } else if (!running) {
      _stopTicker();
    }
  }

  void _stopTicker() {
    _ticker?.cancel();
    _ticker = null;
  }

  @override
  void dispose() {
    _stopTicker();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ViewModelBuilder<ReceiptSurveyViewModel>(
      // A second receipt link while this screen is open keeps the same route, so
      // a new token must start over with its own view model (QR-006).
      key: ValueKey(widget.token),
      create: (context) => ReceiptSurveyViewModel(
        api: AppScope.of(context).api,
        token: widget.token,
        now: widget.now,
      ),
      onReady: (vm) {
        _vm = vm;
        vm.open();
      },
      builder: (context, vm) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) _syncTicker();
        });
        return Scaffold(
          appBar: AppBar(
            leading: const BackOrHomeButton(),
            title: const Text('Rate your visit'),
          ),
          body: SafeArea(child: _body(context, vm)),
        );
      },
    );
  }

  Widget _body(BuildContext context, ReceiptSurveyViewModel vm) => switch (vm.stage) {
    ReceiptStage.opening => const Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          CircularProgressIndicator(),
          SizedBox(height: 16),
          Text('Opening your receipt code…'),
        ],
      ),
    ),
    ReceiptStage.failed => _Message(
      key: const Key('receipt_failed'),
      icon: Icons.cloud_off,
      title: 'Could not open the code',
      text: vm.message ?? 'Something went wrong. Please try again.',
      primary: FilledButton(onPressed: vm.open, child: const Text('Try again')),
    ),
    ReceiptStage.closed => _Message(
      key: const Key('receipt_closed'),
      icon: Icons.block,
      title: 'This code can’t be used',
      text: vm.message ?? 'This receipt code is no longer valid.',
      primary: FilledButton(
        onPressed: () => context.go('/home'),
        child: const Text('Find a place to study'),
      ),
    ),
    ReceiptStage.done => _Message(
      key: const Key('receipt_done'),
      icon: Icons.check_circle_outline,
      title: 'Thanks! Your survey was saved.',
      text: _doneText(vm),
      primary: FilledButton(
        key: const Key('receipt_see_points'),
        onPressed: () => context.go('/rewards'),
        child: const Text('See my points'),
      ),
      secondary: TextButton(
        onPressed: () => context.go('/home'),
        child: const Text('Done'),
      ),
    ),
    ReceiptStage.answering => _form(context, vm),
  };

  /// RWD-012: say how many points, or why none.
  String _doneText(ReceiptSurveyViewModel vm) {
    final survey = vm.result!;
    if (survey.pointsAwarded > 0) return 'You earned ${pointsText(survey.pointsAwarded)}.';
    return 'No points this time: ${survey.noPointsReason ?? 'no points were awarded.'} '
        'Your answers still help other students.';
  }

  Widget _form(BuildContext context, ReceiptSurveyViewModel vm) {
    final scheme = Theme.of(context).colorScheme;
    final text = Theme.of(context).textTheme;
    final code = vm.code!;
    final timeUp = vm.timeUp;
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
      children: [
        Text('How is it at', style: text.titleMedium?.copyWith(color: scheme.outline)),
        Text(
          code.venueName,
          key: const Key('receipt_venue'),
          style: text.headlineSmall?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: timeUp ? scheme.errorContainer : scheme.secondaryContainer,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.timer_outlined,
                      color: timeUp ? scheme.onErrorContainer : scheme.onSecondaryContainer),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      timeUp ? 'Time is up' : 'Time left to answer',
                      style: text.titleSmall?.copyWith(
                        color: timeUp ? scheme.onErrorContainer : scheme.onSecondaryContainer,
                      ),
                    ),
                  ),
                  Text(
                    countdownText(vm.remaining),
                    key: const Key('receipt_countdown'),
                    style: text.titleLarge?.copyWith(
                      fontWeight: FontWeight.bold,
                      fontFeatures: const [FontFeature.tabularFigures()],
                      color: timeUp ? scheme.onErrorContainer : scheme.onSecondaryContainer,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: LinearProgressIndicator(
                  value: vm.remainingFraction,
                  minHeight: 6,
                  semanticsLabel: 'Time left to answer',
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'This receipt code is now linked to your account and works once.',
                style: text.bodySmall?.copyWith(
                  color: timeUp ? scheme.onErrorContainer : scheme.onSecondaryContainer,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        const Text('Answer what you know. You can skip any question.'),
        const SizedBox(height: 4),
        SurveyQuestion(
          keyPrefix: 'receipt-crowd',
          title: 'Crowd',
          value: vm.crowd,
          enabled: !vm.sending && !timeUp,
          choices: const [
            ('not_crowded', 'Not crowded'),
            ('slightly_crowded', 'Slightly'),
            ('moderately_crowded', 'Moderately'),
            ('very_crowded', 'Very crowded'),
          ],
          onChanged: vm.setCrowd,
        ),
        SurveyQuestion(
          keyPrefix: 'receipt-noise',
          title: 'Noise',
          value: vm.noise,
          enabled: !vm.sending && !timeUp,
          choices: const [
            ('quiet', 'Quiet'),
            ('moderate', 'Moderate'),
            ('noisy', 'Noisy'),
          ],
          onChanged: vm.setNoise,
        ),
        SurveyQuestion(
          keyPrefix: 'receipt-wifi',
          title: 'Wi-Fi',
          value: vm.wifi,
          enabled: !vm.sending && !timeUp,
          choices: const [
            ('poor', 'Poor'),
            ('average', 'Average'),
            ('good', 'Good'),
            ('not_used', 'Didn’t use it'),
          ],
          onChanged: vm.setWifi,
        ),
        if (vm.message != null)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(
              vm.message!,
              key: const Key('receipt_error'),
              style: TextStyle(color: scheme.error),
            ),
          ),
        const SizedBox(height: 16),
        FilledButton(
          key: const Key('receipt_send'),
          style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
          onPressed: vm.canSend ? () => vm.send() : null,
          child: Text(vm.sending ? 'Sending…' : 'Send survey'),
        ),
      ],
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({
    super.key,
    required this.icon,
    required this.title,
    required this.text,
    required this.primary,
    this.secondary,
  });

  final IconData icon;
  final String title;
  final String text;
  final Widget primary;
  final Widget? secondary;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(icon, size: 56, color: Theme.of(context).colorScheme.primary),
            const SizedBox(height: 16),
            Text(title, style: textTheme.titleLarge, textAlign: TextAlign.center),
            const SizedBox(height: 8),
            Text(text, textAlign: TextAlign.center),
            const SizedBox(height: 24),
            SizedBox(width: double.infinity, child: primary),
            if (secondary != null) ...[
              const SizedBox(height: 8),
              secondary!,
            ],
          ],
        ),
      ),
    );
  }
}
