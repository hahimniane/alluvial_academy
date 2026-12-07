import 'package:flutter/material.dart';

/// Native builds never reach this widget — [AdminFormsBuilderEntry] shows
/// [FormsListScreen] off the web. It exists only to satisfy the conditional
/// import.
class AdminFormsBuilderWebFrame extends StatelessWidget {
  /// 'list' (the Forms page) or 'create' (the Create Form builder).
  final String view;

  const AdminFormsBuilderWebFrame({super.key, this.view = 'list'});

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
