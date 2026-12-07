// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

import '../../../core/models/employee_model.dart';
import '../../livekit/services/video_call_service.dart';
import '../../recordings/screens/class_recordings_screen.dart';
import '../../shift_management/models/teaching_shift.dart';
import '../../shift_management/services/shift_service.dart';
import '../../shift_management/widgets/create_shift_dialog.dart'
    show EmployeeSelectionDialog;
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

/// Embeds the Next.js Classes page (`/admin/classes/?embed=1`) inside the
/// Flutter web app's content area, so admins keep their own Flutter sidebar
/// and top bar. Same origin, so the signed-in Firebase session carries over.
///
/// The page asks this frame, by `postMessage`, to run what stays in Flutter
/// so it behaves exactly as ZoomScreen does:
/// - `join`: VideoCallService.joinClass — the same checks, loading dialog,
///   callables and full-screen class route (Zoom or RealtimeKit);
/// - `openRecordings`: push ClassRecordingsScreen, as the app bar button did;
/// - `pickTeacher`: the filter's teacher picker (EmployeeSelectionDialog over
///   ShiftService.getAvailableTeachers), answered with `teacherPicked`;
/// - `pickDateRange`: the filter's date range picker, answered with
///   `dateRangePicked` and the label the Flutter dialog showed.
class AdminZoomWebFrame extends StatefulWidget {
  const AdminZoomWebFrame({super.key});

  @override
  State<AdminZoomWebFrame> createState() => _AdminZoomWebFrameState();
}

class _AdminZoomWebFrameState extends State<AdminZoomWebFrame> {
  static const _source = 'alluwal-admin-classes';

  late final String _viewType;
  late final html.IFrameElement _iframe;
  StreamSubscription<html.MessageEvent>? _messages;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _viewType = 'admin-zoom-frame-${DateTime.now().microsecondsSinceEpoch}';
    final src = Uri(
      path: '/admin/classes/',
      queryParameters: {'embed': '1', 'frame': _viewType},
    ).toString();
    _iframe = html.IFrameElement()
      ..src = src
      ..style.border = '0'
      ..style.width = '100%'
      ..style.height = '100%';
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) => _iframe);
    _messages = html.window.onMessage.listen(_onMessage);
  }

  /// Tells the page something happened.
  void _tell(String type, [Map<String, Object?> extra = const {}]) {
    _iframe.contentWindow?.postMessage(
      {'source': _source, 'type': type, ...extra},
      html.window.location.origin,
    );
  }

  void _onMessage(html.MessageEvent event) {
    if (!mounted || event.origin != html.window.location.origin) return;
    final data = event.data;
    if (data is! Map) return;
    if (data['source'] != _source || data['frame'] != _viewType) return;
    // One Flutter action at a time, as the screen's own dialogs allow.
    if (_busy) return;
    _busy = true;
    final type = data['type']?.toString() ?? '';
    unawaited(_run(type, data).whenComplete(() => _busy = false));
  }

  Future<void> _run(String type, Map data) async {
    try {
      switch (type) {
        case 'join':
          await _join(data['shiftId']?.toString() ?? '');
        case 'openRecordings':
          await Navigator.of(context).push(
            MaterialPageRoute(builder: (_) => const ClassRecordingsScreen()),
          );
        case 'pickTeacher':
          await _pickTeacher(data['selectedId']?.toString() ?? '');
        case 'pickDateRange':
          await _pickDateRange(data['start'], data['end']);
      }
    } catch (e) {
      if (type == 'pickTeacher') _tell('teachersLoaded');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('$e'), backgroundColor: Colors.red),
      );
    }
  }

  /// The class as the screen's stream holds it, then the screen's own join.
  Future<void> _join(String docId) async {
    if (docId.isEmpty) return;
    final snap = await FirebaseFirestore.instance
        .collection('teaching_shifts')
        .doc(docId)
        .get();
    if (!snap.exists || !mounted) return;
    final shift = TeachingShift.fromFirestore(snap);
    // ZoomScreen passes isTeacher: !isStudent, which is true for admins.
    await VideoCallService.joinClass(context, shift, isTeacher: true);
  }

  Future<void> _pickTeacher(String selectedId) async {
    final teachers = await ShiftService.getAvailableTeachers();
    _tell('teachersLoaded');
    if (!mounted || teachers.isEmpty) return;
    final selected = await showDialog<List<Employee>>(
      context: context,
      builder: (context) => EmployeeSelectionDialog(
        employees: teachers,
        selectedIds: selectedId.isEmpty ? <String>{} : <String>{selectedId},
        title: AppLocalizations.of(context)!.selectTeacher,
        idSelector: (t) => t.documentId,
      ),
    );
    if (!mounted || selected == null || selected.isEmpty) return;
    final teacher = selected.first;
    _tell('teacherPicked', {
      'teacher': {
        'id': teacher.documentId,
        'email': teacher.email,
        'firstName': teacher.firstName,
        'lastName': teacher.lastName,
      },
    });
  }

  Future<void> _pickDateRange(Object? start, Object? end) async {
    DateTimeRange? initial;
    if (start is num && end is num) {
      initial = DateTimeRange(
        start: DateTime.fromMillisecondsSinceEpoch(start.toInt()),
        end: DateTime.fromMillisecondsSinceEpoch(end.toInt()),
      );
    }
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime.now().subtract(const Duration(days: 365)),
      lastDate: DateTime.now().add(const Duration(days: 365 * 2)),
      initialDateRange: initial,
      builder: (context, child) {
        if (child == null) return const SizedBox.shrink();
        return Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: child,
          ),
        );
      },
    );
    if (picked == null || !mounted) return;
    final localizations = MaterialLocalizations.of(context);
    _tell('dateRangePicked', {
      'start': picked.start.millisecondsSinceEpoch,
      'end': picked.end.millisecondsSinceEpoch,
      'label': '${localizations.formatShortDate(picked.start)} → '
          '${localizations.formatShortDate(picked.end)}',
    });
  }

  @override
  void dispose() {
    _messages?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // A Flutter dialog, picker or class drawn over the page must get the
    // clicks, not the iframe under it.
    final onTop = ModalRoute.isCurrentOf(context) ?? true;
    _iframe.style.pointerEvents = onTop ? '' : 'none';
    return HtmlElementView(viewType: _viewType);
  }
}
