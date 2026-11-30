import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/models/support.dart';
import '../../core/services.dart';
import '../../core/widgets/view_model_builder.dart';
import 'contact_support_view_model.dart';
import 'repository.dart';

/// SUP: contact support, for a student who is signed in or not (for example
/// one whose account was suspended and cannot sign in).
class ContactSupportView extends StatelessWidget {
  const ContactSupportView({
    super.key,
    this.topic = SupportTopic.other,
    this.email,
  });

  /// Preselected topic, from the link that opened this screen.
  final SupportTopic topic;

  /// Account e-mail to prefill when nobody is signed in.
  final String? email;

  @override
  Widget build(BuildContext context) {
    return ViewModelBuilder<ContactSupportViewModel>(
      create: (context) {
        final s = AppScope.of(context);
        final repository = SupportRepository(s.api, s.session);
        // Signed in: the request is about this account, so it cannot be changed.
        final ownEmail = repository.knownOwnEmail;
        return ContactSupportViewModel(
          repository,
          topic: topic,
          accountEmail: ownEmail ?? email,
          accountEmailLocked: ownEmail != null,
        );
      },
      // Signed in after an app restart: load the account first (see the view model).
      onReady: (vm) => vm.loadAccount(),
      builder: (context, vm) {
        // Back and Done agree: go back, or else home / sign-in (a suspended
        // student has no home to go to).
        void done() {
          if (context.canPop()) {
            context.pop();
          } else {
            context.go(
              AppScope.of(context).session.isSignedIn ? '/home' : '/signin',
            );
          }
        }

        return Scaffold(
          appBar: AppBar(
            leading: BackButton(onPressed: done),
            title: const Text('Contact support'),
          ),
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: vm.sentReference != null
                  ? _sent(context, vm, done)
                  : vm.loading
                  ? const [
                      Padding(
                        padding: EdgeInsets.symmetric(vertical: 48),
                        child: Center(
                          child: CircularProgressIndicator(
                            key: Key('support_loading'),
                            semanticsLabel: 'Loading your account',
                          ),
                        ),
                      ),
                    ]
                  : _form(context, vm),
            ),
          ),
        );
      },
    );
  }

  List<Widget> _sent(
    BuildContext context,
    ContactSupportViewModel vm,
    VoidCallback done,
  ) {
    return [
      Icon(
        Icons.mark_email_read_outlined,
        size: 48,
        color: Theme.of(context).colorScheme.primary,
      ),
      const SizedBox(height: 16),
      Text(
        'Request ${vm.sentReference} sent. '
        'Check ${vm.replyEmail} for a link to follow your request.',
        key: const Key('support_sent'),
        style: Theme.of(context).textTheme.titleMedium,
      ),
      const SizedBox(height: 20),
      FilledButton(
        key: const Key('support_done'),
        onPressed: done,
        child: const Text('Done'),
      ),
    ];
  }

  List<Widget> _form(BuildContext context, ContactSupportViewModel vm) {
    return [
      // One accessible label: the decorator's labelText (no extra Semantics).
      InputDecorator(
        decoration: const InputDecoration(labelText: 'What is this about?'),
        child: DropdownButtonHideUnderline(
          child: DropdownButton<SupportTopic>(
            key: const Key('support_topic'),
            value: vm.topic,
            isExpanded: true,
            items: [
              for (final t in SupportTopic.values)
                DropdownMenuItem(value: t, child: Text(t.label)),
            ],
            onChanged: vm.busy
                ? null
                : (t) {
                    if (t != null) vm.setTopic(t);
                  },
          ),
        ),
      ),
      const SizedBox(height: 12),
      _SupportEmailField(
        fieldKey: const Key('support_account_email'),
        label: 'Your StudySpot account e-mail',
        value: vm.accountEmail,
        errorText: vm.errors['accountEmail'],
        readOnly: vm.accountEmailLocked,
        onChanged: vm.setAccountEmail,
      ),
      const SizedBox(height: 12),
      _SupportEmailField(
        fieldKey: const Key('support_reply_email'),
        label: 'Where should we reply?',
        helperText: "We'll send a private link here. Use an inbox you can open.",
        value: vm.replyEmail,
        errorText: vm.errors['replyEmail'],
        onChanged: vm.setReplyEmail,
      ),
      const SizedBox(height: 12),
      TextField(
        key: const Key('support_message'),
        minLines: 4,
        maxLines: 8,
        maxLength: ContactSupportViewModel.maxMessageLength,
        keyboardType: TextInputType.multiline,
        decoration: InputDecoration(
          labelText: 'Message',
          alignLabelWithHint: true,
          counterText:
              '${vm.message.length}/${ContactSupportViewModel.maxMessageLength}',
          errorText: vm.errors['message'],
        ),
        onChanged: vm.setMessage,
      ),
      const SizedBox(height: 20),
      if (vm.generalError != null) ...[
        Text(
          vm.generalError!,
          key: const Key('support_error'),
          style: TextStyle(color: Theme.of(context).colorScheme.error),
        ),
        const SizedBox(height: 12),
      ],
      FilledButton(
        key: const Key('support_send'),
        onPressed: vm.canSubmit ? () => vm.submit() : null,
        child: vm.busy
            ? const SizedBox(
                height: 20,
                width: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Text('Send'),
      ),
    ];
  }
}

/// An e-mail field whose text can also be changed by the view model (the reply
/// e-mail follows the account e-mail until the student edits it).
class _SupportEmailField extends StatefulWidget {
  const _SupportEmailField({
    required this.fieldKey,
    required this.label,
    required this.value,
    required this.onChanged,
    this.helperText,
    this.errorText,
    this.readOnly = false,
  });

  final Key fieldKey;
  final String label;
  final String value;
  final String? helperText;
  final String? errorText;
  final bool readOnly;
  final ValueChanged<String> onChanged;

  @override
  State<_SupportEmailField> createState() => _SupportEmailFieldState();
}

class _SupportEmailFieldState extends State<_SupportEmailField> {
  late final TextEditingController _controller = TextEditingController(
    text: widget.value,
  );

  @override
  void didUpdateWidget(_SupportEmailField old) {
    super.didUpdateWidget(old);
    if (_controller.text != widget.value) _controller.text = widget.value;
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return TextField(
      key: widget.fieldKey,
      controller: _controller,
      readOnly: widget.readOnly,
      keyboardType: TextInputType.emailAddress,
      autofillHints: const [AutofillHints.email],
      decoration: InputDecoration(
        labelText: widget.label,
        helperText: widget.helperText,
        helperMaxLines: 2,
        errorText: widget.errorText,
        suffixIcon: widget.readOnly ? const Icon(Icons.lock_outline) : null,
      ),
      onChanged: widget.onChanged,
    );
  }
}
