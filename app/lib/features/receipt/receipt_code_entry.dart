import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/models/receipt.dart';

/// "Have a receipt code?" on the Rewards tab (PB-22). The normal way in is the
/// phone camera opening the receipt link; this is the fallback when a camera
/// or browser does not hand the link to the app (SDS 11, deep-link risk): the
/// student pastes the link, or the code under the QR, and lands on the same
/// receipt survey.
class ReceiptCodeEntryCard extends StatelessWidget {
  const ReceiptCodeEntryCard({super.key});

  @override
  Widget build(BuildContext context) {
    return Card(
      key: const Key('receipt_entry_card'),
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: Theme.of(context).colorScheme.outlineVariant),
      ),
      child: ListTile(
        leading: const Icon(Icons.qr_code_2),
        title: const Text('Have a receipt code?'),
        subtitle: const Text(
          'Scan the QR on your receipt with your camera, or paste its link here.',
        ),
        trailing: TextButton(
          key: const Key('receipt_entry_open'),
          onPressed: () => _ask(context),
          child: const Text('Enter'),
        ),
      ),
    );
  }

  Future<void> _ask(BuildContext context) async {
    final token = await showDialog<String>(
      context: context,
      builder: (_) => const _ReceiptCodeDialog(),
    );
    if (token != null && context.mounted) context.go(receiptRoute(token));
  }
}

class _ReceiptCodeDialog extends StatefulWidget {
  const _ReceiptCodeDialog();

  @override
  State<_ReceiptCodeDialog> createState() => _ReceiptCodeDialogState();
}

class _ReceiptCodeDialogState extends State<_ReceiptCodeDialog> {
  final _controller = TextEditingController();
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    final token = receiptTokenFrom(_controller.text);
    if (token == null) {
      setState(() => _error = 'That is not a StudySpot receipt link or code.');
      return;
    }
    Navigator.pop(context, token);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Enter receipt code'),
      content: TextField(
        key: const Key('receipt_entry_field'),
        controller: _controller,
        autofocus: true,
        autocorrect: false,
        enableSuggestions: false,
        decoration: InputDecoration(
          labelText: 'Receipt link or code',
          hintText: 'https://…/receipt/…',
          errorText: _error,
        ),
        onChanged: (_) {
          if (_error != null) setState(() => _error = null);
        },
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(
          key: const Key('receipt_entry_submit'),
          onPressed: _submit,
          child: const Text('Open survey'),
        ),
      ],
    );
  }
}
