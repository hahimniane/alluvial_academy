import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminAuditEntry] shows
/// [AdminAuditScreen] off the web. It exists only to satisfy the conditional
/// import.
class AdminAuditWebFrame extends StatelessWidget {
  final String? initialTeacherId;
  final String? initialYearMonth;
  final bool pushed;

  const AdminAuditWebFrame({
    super.key,
    this.initialTeacherId,
    this.initialYearMonth,
    this.pushed = false,
  });

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
