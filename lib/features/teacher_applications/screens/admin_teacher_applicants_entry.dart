import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';

import '../services/admin_teacher_applicants_web_cutover.dart';
import 'admin_teacher_applicants_web_frame.dart';
import 'teacher_application_management_screen.dart';

/// The admin dashboard's Teacher Applicants item. On the web, an admin named by
/// `settings/admin_teacher_applicants_web_cutover` gets the Next.js page in a frame;
/// everyone else — and every native build — keeps [TeacherApplicationManagementScreen].
class AdminTeacherApplicantsEntry extends StatefulWidget {
  const AdminTeacherApplicantsEntry({super.key});

  @override
  State<AdminTeacherApplicantsEntry> createState() => _AdminTeacherApplicantsEntryState();
}

class _AdminTeacherApplicantsEntryState extends State<AdminTeacherApplicantsEntry> {
  late final Future<bool> _useWeb;

  @override
  void initState() {
    super.initState();
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';
    _useWeb = kIsWeb
        ? AdminTeacherApplicantsWebCutover.shouldUseWebPage(uid)
        : Future<bool>.value(false);
  }

  @override
  Widget build(BuildContext context) {
    if (!kIsWeb) return const TeacherApplicationManagementScreen();
    return FutureBuilder<bool>(
      future: _useWeb,
      builder: (context, snapshot) {
        if (snapshot.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        return snapshot.data == true
            ? const AdminTeacherApplicantsWebFrame()
            : const TeacherApplicationManagementScreen();
      },
    );
  }
}
