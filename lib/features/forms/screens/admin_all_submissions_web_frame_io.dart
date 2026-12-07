import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminAllSubmissionsEntry] shows
/// [AdminAllSubmissionsScreen] off the web. It exists only to satisfy the
/// conditional import.
class AdminAllSubmissionsWebFrame extends StatelessWidget {
  final String? initialTeacherId;
  final String? initialYearMonth;
  final bool pushed;

  const AdminAllSubmissionsWebFrame({
    super.key,
    this.initialTeacherId,
    this.initialYearMonth,
    this.pushed = false,
  });

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
