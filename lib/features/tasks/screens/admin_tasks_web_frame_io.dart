import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminTasksEntry] shows
/// [QuickTasksScreen] off the web. It exists only to satisfy the conditional
/// import.
class AdminTasksWebFrame extends StatelessWidget {
  const AdminTasksWebFrame({super.key});

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
