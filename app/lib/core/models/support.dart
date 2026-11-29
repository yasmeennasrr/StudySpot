/// What a support request is about (SUP, support design 2026-11-29).
/// [wire] is the value the backend accepts; [label] is shown in the picker.
enum SupportTopic {
  accountSuspended('account_suspended', 'My account was suspended'),
  signIn('sign_in', "I can't sign in"),
  other('other', 'Something else');

  const SupportTopic(this.wire, this.label);

  final String wire;
  final String label;

  /// Unknown or missing values become [other].
  static SupportTopic fromWire(String? v) {
    for (final t in SupportTopic.values) {
      if (t.wire == v) return t;
    }
    return SupportTopic.other;
  }
}
