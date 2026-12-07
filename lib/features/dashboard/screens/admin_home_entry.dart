import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../../../core/services/user_role_service.dart';
import '../../../core/web_cutover/admin_web_cutover.dart';
import 'admin_dashboard_screen.dart';
import 'admin_home_web_frame.dart';

/// Dashboard case 0. On the web, an admin (acting as admin) named by
/// settings/admin_home_web_cutover gets the Next.js admin home in this content
/// area. Every other role reaching index 0 — teachers, an admin switched to
/// teacher, and anyone else — and every native build keeps [AdminDashboard].
class AdminHomeEntry extends StatefulWidget {
  final int? refreshTrigger;
  final void Function(int screenIndex)? onNavigate;

  const AdminHomeEntry({super.key, this.refreshTrigger, this.onNavigate});

  @override
  State<AdminHomeEntry> createState() => _AdminHomeEntryState();
}

class _AdminHomeEntryState extends State<AdminHomeEntry> {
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
      // The active role, so an admin who switched to teacher keeps the
      // teacher home.
      if (!await UserRoleService.isAdmin()) return false;
    } catch (_) {
      return false;
    }
    return AdminWebCutover.shouldUseWebPage(AdminWebCutover.adminHome, uid);
  }

  Widget _flutter() => AdminDashboard(
        refreshTrigger: widget.refreshTrigger,
        onNavigate: widget.onNavigate,
      );

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return _flutter();
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.data != true) return _flutter();
        // A new refresh trigger reloads the page, as AdminDashboard reloads
        // its data.
        return AdminHomeWebFrame(
          key: ValueKey(widget.refreshTrigger),
          onNavigate: widget.onNavigate,
        );
      },
    );
  }
}
