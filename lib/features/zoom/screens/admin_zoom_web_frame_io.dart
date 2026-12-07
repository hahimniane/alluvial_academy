import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminZoomEntry] shows
/// [ZoomScreen] off the web. It exists only to satisfy the conditional
/// import.
class AdminZoomWebFrame extends StatelessWidget {
  const AdminZoomWebFrame({super.key});

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
