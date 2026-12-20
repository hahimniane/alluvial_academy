// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:alluwalacademyadmin/core/web_cutover/embedded_page_view_web.dart';

import '../../audit/screens/admin_audit_entry.dart';

/// Embeds the Next.js All Submissions page (`/admin/all-submissions/?embed=1`)
/// inside the Flutter web app's content area, so admins keep their own Flutter
/// sidebar and top bar. Same origin, so the signed-in Firebase session carries
/// over.
///
/// The page asks this frame, by `postMessage`, for the two things only the
/// Flutter app can do: open the teacher's audit screen, and go back when the
/// page was opened as its own route.
class AdminAllSubmissionsWebFrame extends StatefulWidget {
  final String? initialTeacherId;
  final String? initialYearMonth;
  final bool pushed;

  const AdminAllSubmissionsWebFrame({
    super.key,
    this.initialTeacherId,
    this.initialYearMonth,
    this.pushed = false,
  });

  @override
  State<AdminAllSubmissionsWebFrame> createState() =>
      _AdminAllSubmissionsWebFrameState();
}

class _AdminAllSubmissionsWebFrameState
    extends State<AdminAllSubmissionsWebFrame> {
  late final String _viewType;
  StreamSubscription<html.MessageEvent>? _messages;

  @override
  void initState() {
    super.initState();
    _viewType =
        'admin-all-submissions-frame-${DateTime.now().microsecondsSinceEpoch}';
    final query = <String, String>{
      'embed': '1',
      'frame': _viewType,
      if ((widget.initialTeacherId ?? '').isNotEmpty)
        'teacher': widget.initialTeacherId!,
      if ((widget.initialYearMonth ?? '').isNotEmpty)
        'month': widget.initialYearMonth!,
      if (widget.pushed) 'back': '1',
    };
    final src =
        Uri(path: '/admin/all-submissions/', queryParameters: query).toString();
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) {
      return html.IFrameElement()
        ..src = src
        ..style.border = '0'
        ..style.width = '100%'
        ..style.height = '100%';
    });
    _messages = html.window.onMessage.listen(_onMessage);
  }

  void _onMessage(html.MessageEvent event) {
    if (!mounted || event.origin != html.window.location.origin) return;
    final data = event.data;
    if (data is! Map) return;
    if (data['source'] != 'alluwal-admin-forms' || data['frame'] != _viewType) {
      return;
    }
    switch (data['type']) {
      case 'openTeacherAudit':
        final teacherId = data['teacherId']?.toString();
        if (teacherId == null || teacherId.isEmpty) return;
        final month = data['yearMonth']?.toString();
        Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => AdminAuditEntry(
              pushed: true,
              initialTeacherId: teacherId,
              initialYearMonth: (month == null || month.isEmpty) ? null : month,
            ),
          ),
        );
      case 'close':
        final navigator = Navigator.of(context);
        if (navigator.canPop()) navigator.pop();
    }
  }

  @override
  void dispose() {
    _messages?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return EmbeddedPageView(viewType: _viewType);
  }
}
