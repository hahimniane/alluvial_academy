// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:alluwalacademyadmin/core/web_cutover/embedded_page_view_web.dart';

/// Embeds the Next.js Teacher Applicants page (`/admin/teacher-applicants/?embed=1`) inside the Flutter
/// web app's content area, so admins keep their own Flutter sidebar and top
/// bar. Same origin, so the signed-in Firebase session carries over.
class AdminTeacherApplicantsWebFrame extends StatefulWidget {
  const AdminTeacherApplicantsWebFrame({super.key});

  @override
  State<AdminTeacherApplicantsWebFrame> createState() => _AdminTeacherApplicantsWebFrameState();
}

class _AdminTeacherApplicantsWebFrameState extends State<AdminTeacherApplicantsWebFrame> {
  late final String _viewType;

  @override
  void initState() {
    super.initState();
    _viewType = 'admin-teacher-applicants-frame-${DateTime.now().microsecondsSinceEpoch}';
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) {
      return html.IFrameElement()
        ..src = '/admin/teacher-applicants/?embed=1'
        ..style.border = '0'
        ..style.width = '100%'
        ..style.height = '100%';
    });
  }

  @override
  Widget build(BuildContext context) {
    return EmbeddedPageView(viewType: _viewType);
  }
}
