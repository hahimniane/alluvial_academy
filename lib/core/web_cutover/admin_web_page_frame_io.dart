import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminWebPageEntry] shows the
/// Flutter screen off the web. It exists only to satisfy the conditional
/// import.
class AdminWebPageFrame extends StatelessWidget {
  final String path;

  const AdminWebPageFrame({super.key, required this.path});

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
