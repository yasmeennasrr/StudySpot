import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/services.dart';
import '../../core/widgets/back_or_home_button.dart';
import '../../core/widgets/view_model_builder.dart';
import 'repository.dart';
import 'sign_in_view_model.dart';

/// PB-04: sign in.
class SignInView extends StatelessWidget {
  const SignInView({super.key, this.from});

  final String? from;

  @override
  Widget build(BuildContext context) {
    return ViewModelBuilder<SignInViewModel>(
      create: (context) {
        final s = AppScope.of(context);
        final expired = s.session.expiredMessage;
        final suspended = s.session.expiredBecauseSuspended;
        s.session.expiredMessage = null;
        s.session.expiredBecauseSuspended = false;
        return SignInViewModel(AuthRepository(s.api, s.session),
            expiredMessage: expired, suspendedNotice: suspended);
      },
      builder: (context, vm) {
        Future<void> done(bool ok) async {
          if (!ok) return;
          if (!context.mounted) {
            vm.finishStaffChoice();
            return;
          }
          // M1: one sign-in. Staff choose between the app and the Staff Console.
          if (vm.isStaff) {
            final console = await showDialog<bool>(
              context: context,
              builder: (_) => const StaffChoiceDialog(),
            );
            if (console == true && context.mounted) {
              final opened = await vm.openStaffConsole();
              if (opened) {
                vm.finishStaffChoice(); // the browser is on its way to the console
                return;
              }
              if (!context.mounted) {
                vm.finishStaffChoice();
                return;
              }
              final message = vm.consoleLinkToShow != null
                  ? 'Open the Staff Console on a computer: ${vm.consoleLinkToShow}'
                  : 'Could not open the Staff Console: ${vm.generalError}';
              ScaffoldMessenger.of(context).showSnackBar(
                SnackBar(
                  key: const Key('staff_console_message'),
                  content: Text(message),
                  duration: const Duration(seconds: 8),
                ),
              );
            }
          }
          vm.finishStaffChoice();
          if (context.mounted) {
            context.go(from == '/account' ? '/home' : from ?? '/home');
          }
        }

        // The e-mail typed, or the one of the account that was just suspended.
        String supportLink(String topic) {
          final typed = vm.email.trim();
          final email = typed.isNotEmpty
              ? typed
              : AppScope.of(context).session.lastEmail ?? '';
          return email.isEmpty
              ? '/support?topic=$topic'
              : '/support?topic=$topic&email=${Uri.encodeComponent(email)}';
        }

        return Scaffold(
          appBar: AppBar(
            leading: const BackOrHomeButton(),
            title: const Text('Sign in'),
          ),
          body: SafeArea(
            child: ListView(
              padding: const EdgeInsets.all(20),
              children: [
                if (vm.expiredMessage != null) ...[
                  Card(
                    child: ListTile(
                      leading: const Icon(Icons.lock_clock),
                      title: Text(vm.expiredMessage!),
                    ),
                  ),
                  const SizedBox(height: 12),
                ],
                TextField(
                  key: const Key('signin_email'),
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.email],
                  decoration: InputDecoration(
                    labelText: 'E-mail',
                    errorText: vm.errors['email'],
                  ),
                  onChanged: vm.setEmail,
                ),
                const SizedBox(height: 12),
                TextField(
                  key: const Key('signin_password'),
                  obscureText: true,
                  decoration: InputDecoration(
                    labelText: 'Password',
                    errorText: vm.errors['password'],
                  ),
                  onChanged: vm.setPassword,
                ),
                const SizedBox(height: 20),
                if (vm.generalError != null) ...[
                  Text(
                    vm.generalError!,
                    key: const Key('signin_error'),
                    style: TextStyle(color: Theme.of(context).colorScheme.error),
                  ),
                  const SizedBox(height: 12),
                ],
                if (vm.suspended) ...[
                  OutlinedButton(
                    key: const Key('signin_contact_support'),
                    onPressed: () =>
                        context.push(supportLink('account_suspended')),
                    child: const Text('Contact support'),
                  ),
                  const SizedBox(height: 12),
                ],
                FilledButton(
                  key: const Key('signin_submit'),
                  onPressed: vm.busy ? null : () async => done(await vm.submit()),
                  child: vm.busy
                      ? const SizedBox(
                          height: 20,
                          width: 20,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Sign in'),
                ),
                TextButton(
                  onPressed: () => context.go(from == null
                      ? '/register'
                      : '/register?from=${Uri.encodeComponent(from!)}'),
                  child: const Text('New here? Create an account'),
                ),
                TextButton(
                  key: const Key('signin_need_help'),
                  onPressed: () => context.push(supportLink('sign_in')),
                  child: const Text('Need help? Contact support'),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

/// M1: after an administrator or moderator signs in, where to go next.
/// Pops true for the Staff Console, false (or null if dismissed) for the app.
class StaffChoiceDialog extends StatelessWidget {
  const StaffChoiceDialog({super.key});

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      key: const Key('staff_choice'),
      title: const Text('Where do you want to go?'),
      content: const Text(
        'You are signed in with a staff account. Open the Staff Console to manage '
        'StudySpot, or continue to the app like a student.',
      ),
      actions: [
        TextButton(
          key: const Key('staff_choice_app'),
          onPressed: () => Navigator.pop(context, false),
          child: const Text('Continue to the app'),
        ),
        FilledButton(
          key: const Key('staff_choice_console'),
          onPressed: () => Navigator.pop(context, true),
          child: const Text('Open the Staff Console'),
        ),
      ],
    );
  }
}
