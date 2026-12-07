import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminTeacherApplicantsEntry] shows
/// [TeacherApplicationManagementScreen] off the web. It exists only to satisfy the
/// conditional import.
class AdminTeacherApplicantsWebFrame extends StatelessWidget {
  const AdminTeacherApplicantsWebFrame({super.key});

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
