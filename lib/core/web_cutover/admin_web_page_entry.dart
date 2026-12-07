import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../services/user_role_service.dart';
import 'admin_web_cutover.dart';
import 'admin_web_page_frame.dart';
import 'admin_web_screens.dart';

/// A dashboard item that has a Next.js twin. On the web, an admin named by the
/// item's switch (see [AdminWebCutover]) gets the Next.js page in a frame in
/// this content area; everyone else — other roles reaching the same index, and
/// every native build — keeps the Flutter screen from [flutterScreen].
class AdminWebPageEntry extends StatefulWidget {
  /// The `settings/<docId>` switch for this screen.
  final String cutoverDocId;

  /// The Next.js route, e.g. `/admin/decision-history/`.
  final String webPath;

  final WidgetBuilder flutterScreen;

  /// Flutter screens the Next.js page may ask to open full screen, by name
  /// (see [AdminWebScreens]), for buttons whose Flutter screen pushed them.
  final Map<String, AdminWebScreenBuilder> webScreens;

  const AdminWebPageEntry({
    super.key,
    required this.cutoverDocId,
    required this.webPath,
    required this.flutterScreen,
    this.webScreens = const {},
  });

  @override
  State<AdminWebPageEntry> createState() => _AdminWebPageEntryState();
}

class _AdminWebPageEntryState extends State<AdminWebPageEntry> {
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
      // Teachers, parents and students reach some of these indexes too; only
      // admins move.
      if (!await UserRoleService.isAdmin()) return false;
    } catch (_) {
      return false;
    }
    return AdminWebCutover.shouldUseWebPage(widget.cutoverDocId, uid);
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return widget.flutterScreen(context);
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        return snapshot.data == true
            ? AdminWebPageFrame(
                path: widget.webPath,
                screens: widget.webScreens,
              )
            : widget.flutterScreen(context);
      },
    );
  }
}
