import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../../../core/services/user_role_service.dart';
import '../services/admin_tasks_web_cutover.dart';
import 'admin_tasks_web_frame.dart';
import 'quick_tasks_screen.dart';

/// The dashboard's Tasks item. On the web, an admin (active role) named by
/// `settings/admin_tasks_web_cutover` gets the Next.js page in a frame;
/// teachers, students, everyone else — and every native build — keep
/// [QuickTasksScreen].
class AdminTasksEntry extends StatefulWidget {
  const AdminTasksEntry({super.key});

  @override
  State<AdminTasksEntry> createState() => _AdminTasksEntryState();
}

class _AdminTasksEntryState extends State<AdminTasksEntry> {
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
      // Teachers and students reach this same dashboard item; only admins move.
      if (!await UserRoleService.isAdmin()) return false;
    } catch (_) {
      return false;
    }
    return AdminTasksWebCutover.shouldUseWebPage(uid);
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return const QuickTasksScreen();
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        return snapshot.data == true
            ? const AdminTasksWebFrame()
            : const QuickTasksScreen();
      },
    );
  }
}
