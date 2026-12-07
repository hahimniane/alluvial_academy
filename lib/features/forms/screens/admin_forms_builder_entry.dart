import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../services/admin_forms_builder_web_cutover.dart';
import 'admin_forms_builder_web_frame.dart';
import 'forms_list_screen.dart';

/// The admin dashboard's Form Builder item. On the web, an admin named by
/// `settings/admin_forms_builder_web_cutover` gets the Next.js Forms page in a
/// frame; everyone else — and every native build — keeps [FormsListScreen].
class AdminFormsBuilderEntry extends StatefulWidget {
  const AdminFormsBuilderEntry({super.key});

  @override
  State<AdminFormsBuilderEntry> createState() => _AdminFormsBuilderEntryState();
}

class _AdminFormsBuilderEntryState extends State<AdminFormsBuilderEntry> {
  late final Future<bool> _useWeb;

  @override
  void initState() {
    super.initState();
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';
    _useWeb = kIsWeb
        ? AdminFormsBuilderWebCutover.shouldUseWebPage(uid)
        : Future<bool>.value(false);
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return const FormsListScreen();
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snapshot.data != true) return const FormsListScreen();
        return const AdminFormsBuilderWebFrame();
      },
    );
  }
}
