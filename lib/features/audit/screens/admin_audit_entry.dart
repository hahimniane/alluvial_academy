import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../../../core/services/user_role_service.dart';
import '../../../core/web_cutover/admin_web_cutover.dart';
import 'admin_audit_screen.dart';
import 'admin_audit_web_frame.dart';

/// The admin dashboard's Audits item (and the "View teacher audit" links in
/// All Submissions). On the web, an admin named by
/// `settings/admin_audit_web_cutover` gets the Next.js page in a frame;
/// everyone else — and every native build — keeps [AdminAuditScreen].
class AdminAuditEntry extends StatefulWidget {
  /// Pre-filter to this teacher on open.
  final String? initialTeacherId;

  /// Pre-select this month (e.g. '2026-11') on open.
  final String? initialYearMonth;

  /// Opened as its own route, so the page offers a back arrow, as the
  /// Flutter screen does when it can pop.
  final bool pushed;

  const AdminAuditEntry({
    super.key,
    this.initialTeacherId,
    this.initialYearMonth,
    this.pushed = false,
  });

  @override
  State<AdminAuditEntry> createState() => _AdminAuditEntryState();
}

class _AdminAuditEntryState extends State<AdminAuditEntry> {
  late final Future<bool> _useWeb;

  @override
  void initState() {
    super.initState();
    _useWeb = kIsWeb ? _decide() : Future<bool>.value(false);
  }

  Future<bool> _decide() async {
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';
    if (uid.isEmpty) return false;
    try {
      if (!await UserRoleService.isAdmin()) return false;
    } catch (_) {
      return false;
    }
    return AdminWebCutover.shouldUseWebPage(AdminWebCutover.audit, uid);
  }

  Widget _flutterScreen() => AdminAuditScreen(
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
        final frame = AdminAuditWebFrame(
          initialTeacherId: widget.initialTeacherId,
          initialYearMonth: widget.initialYearMonth,
          pushed: widget.pushed,
        );
        return widget.pushed ? Scaffold(body: frame) : frame;
      },
    );
  }
}
