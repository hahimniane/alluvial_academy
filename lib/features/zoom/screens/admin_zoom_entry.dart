import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../../../core/services/user_role_service.dart';
import '../../../core/web_cutover/admin_web_cutover.dart';
import 'admin_zoom_web_frame.dart';
import 'zoom_screen.dart';

/// The dashboard's Classes item (case 12). On the web, an admin named by
/// `settings/admin_zoom_web_cutover` gets the Next.js page in a frame;
/// everyone else — teachers and students reaching the same item, and every
/// native build — keeps [ZoomScreen].
class AdminZoomEntry extends StatefulWidget {
  const AdminZoomEntry({super.key});

  @override
  State<AdminZoomEntry> createState() => _AdminZoomEntryState();
}

class _AdminZoomEntryState extends State<AdminZoomEntry> {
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
      // The active role decides, as in ZoomScreen: an admin who switched to
      // teacher keeps the teacher's Flutter view.
      if (!await UserRoleService.isAdmin()) return false;
    } catch (_) {
      return false;
    }
    return AdminWebCutover.shouldUseWebPage(AdminWebCutover.zoom, uid);
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return const ZoomScreen();
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        return snapshot.data == true
            ? const AdminZoomWebFrame()
            : const ZoomScreen();
      },
    );
  }
}
