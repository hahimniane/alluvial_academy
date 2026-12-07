import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../services/admin_forms_submissions_web_cutover.dart';
import 'admin_all_submissions_screen.dart';
import 'admin_all_submissions_web_frame.dart';

/// The admin dashboard's All Submissions item (and the audit screen's
/// "View submissions" link). On the web, an admin named by
/// `settings/admin_forms_submissions_web_cutover` gets the Next.js page in a
/// frame; everyone else — and every native build — keeps
/// [AdminAllSubmissionsScreen].
class AdminAllSubmissionsEntry extends StatefulWidget {
  final String? initialTeacherId;
  final String? initialYearMonth;

  /// Opened as its own route (from the audit screen), so the page offers a
  /// back arrow, as the Flutter screen does when it can pop.
  final bool pushed;

  const AdminAllSubmissionsEntry({
    super.key,
    this.initialTeacherId,
    this.initialYearMonth,
    this.pushed = false,
  });

  @override
  State<AdminAllSubmissionsEntry> createState() =>
      _AdminAllSubmissionsEntryState();
}

class _AdminAllSubmissionsEntryState extends State<AdminAllSubmissionsEntry> {
  late final Future<bool> _useWeb;

  @override
  void initState() {
    super.initState();
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';
    _useWeb = kIsWeb
        ? AdminFormsSubmissionsWebCutover.shouldUseWebPage(uid)
        : Future<bool>.value(false);
  }

  Widget _flutterScreen() => AdminAllSubmissionsScreen(
        initialTeacherId: widget.initialTeacherId,
        initialYearMonth: widget.initialYearMonth,
      );

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return _flutterScreen();
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.data != true) return _flutterScreen();
        final frame = AdminAllSubmissionsWebFrame(
          initialTeacherId: widget.initialTeacherId,
          initialYearMonth: widget.initialYearMonth,
          pushed: widget.pushed,
        );
        return widget.pushed ? Scaffold(body: frame) : frame;
      },
    );
  }
}
