import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminHomeEntry] shows
/// [AdminDashboard] off the web. It exists only to satisfy the conditional
/// import.
class AdminHomeWebFrame extends StatelessWidget {
  final void Function(int screenIndex)? onNavigate;

  const AdminHomeWebFrame({super.key, this.onNavigate});

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
