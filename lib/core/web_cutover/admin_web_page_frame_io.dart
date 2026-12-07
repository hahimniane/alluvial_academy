import 'package:flutter/material.dart';

import 'admin_web_screens.dart';

/// Native builds never reach this widget — [AdminWebPageEntry] shows the
/// Flutter screen off the web. It exists only to satisfy the conditional
/// import.
class AdminWebPageFrame extends StatelessWidget {
  final String path;
  final Map<String, String> query;
  final Map<String, AdminWebScreenBuilder> screens;

  const AdminWebPageFrame({
    super.key,
    required this.path,
    this.query = const {},
    this.screens = const {},
  });

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
