// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:alluwalacademyadmin/core/web_cutover/embedded_page_view_web.dart';

import '../../forms/screens/admin_all_submissions_entry.dart';
import '../models/admin_audit.dart';
import '../models/teacher_audit_full.dart';
import '../services/admin_audit_service.dart';
import '../services/audit_performance_optimizer.dart';
import '../services/teacher_audit_service.dart';
import '../widgets/admin_audit_detail/admin_audit_evaluation_workspace.dart';
import '../widgets/audit_detail_panel.dart';
import '../widgets/teacher_dispute_resolution_dialog.dart';
import 'admin_audit_review_screen.dart';
import 'admin_audit_screen.dart';
import 'coach_evaluation_screen.dart';

/// Embeds the Next.js Audits page (`/admin/audits/?embed=1`) inside the
/// Flutter web app's content area, so admins keep their own Flutter sidebar
/// and top bar. Same origin, so the signed-in Firebase session carries over.
///
/// The page asks this frame, by `postMessage`, to run what stays in Flutter:
/// generating audits (teachers and leaders), the Excel export dialog, Review
/// Mode, the CEO/Founder review, the coach evaluation, the audit detail panel
/// when something in it is edited, the dispute dialog, the audit chat, the
/// leader evaluation workspace and the teacher's submissions. Each runs the same Flutter code as the Flutter
/// screen; when it changes data this frame tells the page to reload.
class AdminAuditWebFrame extends StatefulWidget {
  final String? initialTeacherId;
  final String? initialYearMonth;
  final bool pushed;

  const AdminAuditWebFrame({
    super.key,
    this.initialTeacherId,
    this.initialYearMonth,
    this.pushed = false,
  });

  @override
  State<AdminAuditWebFrame> createState() => _AdminAuditWebFrameState();
}

class _AdminAuditWebFrameState extends State<AdminAuditWebFrame> {
  static const _source = 'alluwal-admin-audit';

  late final String _viewType;
  late final html.IFrameElement _iframe;
  StreamSubscription<html.MessageEvent>? _messages;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _viewType = 'admin-audit-frame-${DateTime.now().microsecondsSinceEpoch}';
    final query = <String, String>{
      'embed': '1',
      'frame': _viewType,
      if ((widget.initialTeacherId ?? '').isNotEmpty)
        'teacher': widget.initialTeacherId!,
      if ((widget.initialYearMonth ?? '').isNotEmpty)
        'month': widget.initialYearMonth!,
      if (widget.pushed) 'back': '1',
    };
    final src = Uri(path: '/admin/audits/', queryParameters: query).toString();
    _iframe = html.IFrameElement()
      ..src = src
      ..style.border = '0'
      ..style.width = '100%'
      ..style.height = '100%';
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) => _iframe);
    _messages = html.window.onMessage.listen(_onMessage);
  }

  /// Tells the page something happened ('reload', 'reloadLeaders',
  /// 'generating').
  void _tell(String type, [Map<String, Object?> extra = const {}]) {
    _iframe.contentWindow?.postMessage(
      {'source': _source, 'type': type, ...extra},
      html.window.location.origin,
    );
  }

  static List<String> _strings(Object? raw) =>
      raw is List ? raw.map((e) => e.toString()).toList() : const [];

  /// The audits the page lists for the same period (same loader as the
  /// Flutter screen).
  Future<List<TeacherAuditFull>> _loadPeriod(Map data) {
    if (data['allTime'] == true) {
      return OptimizedAuditLoader.loadAuditsOptimized(allTime: true);
    }
    final months = _strings(data['months']);
    if (months.length > 1) {
      return OptimizedAuditLoader.loadAuditsOptimized(yearMonths: months);
    }
    return OptimizedAuditLoader.loadAuditsOptimized(
        yearMonth: months.isEmpty ? null : months.first);
  }

  Future<TeacherAuditFull?> _loadAudit(Object? id) async {
    final docId = id?.toString() ?? '';
    if (docId.isEmpty) return null;
    final snap = await FirebaseFirestore.instance
        .collection('teacher_audits')
        .doc(docId)
        .get(const GetOptions(source: Source.server));
    return snap.exists ? TeacherAuditFull.fromFirestore(snap) : null;
  }

  void _onMessage(html.MessageEvent event) {
    if (!mounted || event.origin != html.window.location.origin) return;
    final data = event.data;
    if (data is! Map) return;
    if (data['source'] != _source || data['frame'] != _viewType) return;
    final type = data['type']?.toString() ?? '';
    if (type == 'close') {
      final navigator = Navigator.of(context);
      if (navigator.canPop()) navigator.pop();
      return;
    }
    // One Flutter action at a time, as the screen's own buttons allow.
    if (_busy) return;
    _busy = true;
    unawaited(_run(type, data).whenComplete(() => _busy = false));
  }

  Future<void> _run(String type, Map data) async {
    try {
      switch (type) {
        case 'generateTeachers':
          await _generateTeachers(data['yearMonth']?.toString() ?? '');
        case 'generateLeaders':
          await _generateLeaders(data['yearMonth']?.toString() ?? '');
        case 'refreshTeachers':
          await _refreshTeachers(
            data['yearMonth']?.toString() ?? '',
            _strings(data['teacherIds']),
          );
        case 'exportExcel':
          await _exportExcel(data);
        case 'reviewMode':
          await _reviewMode(data);
        case 'review':
          final audit = await _loadAudit(data['auditId']);
          if (audit == null || !mounted) return;
          AdminAuditReviewFlow(
            context: context,
            reload: () async => _tell('reload'),
          ).showReviewDialog(audit);
        case 'editEvaluation':
          await _editEvaluation(data['auditId']);
        case 'openDetail':
          await _openDetail(data['auditId'], data['tab']);
        case 'dispute':
          final audit = await _loadAudit(data['auditId']);
          if (audit == null || !mounted) return;
          final updated = await openTeacherDisputeResolutionDialog(
            context,
            audit,
            readOnly: data['readOnly'] == true,
          );
          if (updated != null) _tell('reload');
        case 'openChat':
          final audit = await _loadAudit(data['auditId']);
          if (audit == null || !mounted) return;
          await AuditDetailFullPanel.openDiscussionChat(context, audit);
        case 'openLeaderEvaluation':
          await _openLeaderEvaluation(data['auditId']);
        case 'openSubmissions':
          await Navigator.of(context).push(
            MaterialPageRoute(
              builder: (_) => AdminAllSubmissionsEntry(
                initialTeacherId: data['teacherId']?.toString(),
                initialYearMonth: data['yearMonth']?.toString(),
                pushed: true,
              ),
            ),
          );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('$e'), backgroundColor: Colors.red),
      );
    }
  }

  Future<void> _generateTeachers(String yearMonth) async {
    if (yearMonth.isEmpty) return;
    var audits = await OptimizedAuditLoader.loadAuditsOptimized(
        yearMonth: yearMonth);
    if (!mounted) return;
    await AdminAuditGenerateFlow(
      context: context,
      yearMonth: yearMonth,
      audits: () => audits,
      onGeneratingChanged: (v) => _tell('generating', {'value': v}),
      reload: () async {
        _tell('reload');
        audits = await OptimizedAuditLoader.loadAuditsOptimized(
            yearMonth: yearMonth);
      },
    ).showGenerateAuditDialog();
  }

  /// Works the named teachers' audits out again from the month's records,
  /// making one for a teacher who has none. Evaluations, adjustments, reviews
  /// and the status are kept (see TeacherAuditService._writeAuditsBatch).
  Future<void> _refreshTeachers(String yearMonth, List<String> teacherIds) async {
    if (yearMonth.isEmpty || teacherIds.isEmpty) return;
    _tell('generating', {'value': true});
    try {
      final results = await TeacherAuditService.computeAuditsBatch(
        teacherIds: teacherIds,
        yearMonth: yearMonth,
      );
      final updated = results.values.where((ok) => ok).length;
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(updated == teacherIds.length
                ? '$updated audit(s) updated'
                : '$updated of ${teacherIds.length} audit(s) updated'),
            backgroundColor: updated == teacherIds.length ? Colors.green : Colors.orange,
          ),
        );
      }
    } finally {
      _tell('generating', {'value': false});
      _tell('reload');
    }
  }

  Future<void> _generateLeaders(String yearMonth) async {
    if (yearMonth.isEmpty) return;
    _tell('generating', {'value': true});
    try {
      await AdminAuditService.generateAdminAudits(yearMonth);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error generating admin audits: $e')),
        );
      }
    } finally {
      _tell('generating', {'value': false});
      _tell('reloadLeaders');
    }
  }

  Future<void> _exportExcel(Map data) async {
    final all = await _loadPeriod(data);
    if (!mounted) return;
    final filtered = [
      for (final id in _strings(data['auditIds']))
        ...all.where((a) => a.id == id),
    ];
    await showAdminAuditExportDialog(
      context,
      audits: filtered,
      allAudits: all,
      yearMonth: data['yearMonth']?.toString() ?? '',
    );
  }

  Future<void> _reviewMode(Map data) async {
    final results = await Future.wait([
      _loadPeriod(data),
      OptimizedTeacherLoader.loadTeachers(),
    ]);
    if (!mounted) return;
    final all = results[0] as List<TeacherAuditFull>;
    final teachers = results[1] as List<Map<String, dynamic>>;
    final audits = [
      for (final id in _strings(data['auditIds']))
        ...all.where((a) => a.id == id),
    ];
    if (audits.isEmpty) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => AdminAuditReviewScreen(
          audits: audits,
          teacherSearchData: {
            for (final t in teachers) (t['id'] ?? '').toString(): t,
          }..remove(''),
        ),
      ),
    );
    _tell('reload');
  }

  Future<void> _editEvaluation(Object? auditId) async {
    final audit = await _loadAudit(auditId);
    if (audit == null || !mounted) return;
    await showGeneralDialog(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'Close evaluation panel',
      barrierColor: Colors.black.withValues(alpha: 0.3),
      transitionDuration: const Duration(milliseconds: 300),
      pageBuilder: (dialogContext, animation, secondaryAnimation) {
        return Align(
          alignment: Alignment.centerRight,
          child: SlideTransition(
            position: Tween<Offset>(
              begin: const Offset(1.0, 0.0),
              end: Offset.zero,
            ).animate(CurvedAnimation(
              parent: animation,
              curve: Curves.easeOutCubic,
            )),
            child: CoachEvaluationScreen(
              audit: audit,
              onSaved: () {
                Navigator.pop(dialogContext);
                _tell('reload');
              },
            ),
          ),
        );
      },
    );
  }

  /// The leader evaluation workspace (scores, section comments, context
  /// forms, summary). Pay, CEO notes and the form breakdown are on the page.
  Future<void> _openLeaderEvaluation(Object? auditId) async {
    final docId = auditId?.toString() ?? '';
    if (docId.isEmpty) return;
    final snap = await FirebaseFirestore.instance
        .collection('admin_audits')
        .doc(docId)
        .get(const GetOptions(source: Source.server));
    if (!snap.exists || !mounted) return;
    final audit = AdminAudit.fromFirestore(snap);
    await showGeneralDialog(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'Dismiss',
      barrierColor: Colors.black.withValues(alpha: 0.25),
      transitionDuration: const Duration(milliseconds: 260),
      pageBuilder: (dialogContext, anim1, anim2) {
        final width = MediaQuery.of(dialogContext).size.width;
        return Align(
          alignment: Alignment.centerRight,
          child: Material(
            color: Colors.white,
            elevation: 12,
            child: SizedBox(
              width: width < 1000 ? width : width * 0.8,
              height: double.infinity,
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 8, 0),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            '${audit.adminName} · ${audit.yearMonth}',
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 15, fontWeight: FontWeight.w700),
                          ),
                        ),
                        IconButton(
                          icon: const Icon(Icons.close),
                          tooltip: MaterialLocalizations.of(dialogContext)
                              .closeButtonTooltip,
                          onPressed: () => Navigator.pop(dialogContext),
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: AdminAuditEvaluationWorkspace(audit: audit),
                  ),
                ],
              ),
            ),
          ),
        );
      },
      transitionBuilder: (context, anim1, anim2, child) {
        return SlideTransition(
          position: Tween<Offset>(
            begin: const Offset(1.0, 0.0),
            end: Offset.zero,
          ).animate(
              CurvedAnimation(parent: anim1, curve: Curves.easeOutCubic)),
          child: child,
        );
      },
    );
    _tell('reloadLeaders');
  }

  Future<void> _openDetail(Object? auditId, Object? tab) async {
    final audit = await _loadAudit(auditId);
    if (audit == null || !mounted) return;
    var changed = false;
    await showGeneralDialog(
      context: context,
      barrierDismissible: true,
      barrierLabel: 'Dismiss',
      barrierColor: Colors.black.withValues(alpha: 0.25),
      transitionDuration: const Duration(milliseconds: 260),
      pageBuilder: (dialogContext, anim1, anim2) {
        return Align(
          alignment: Alignment.centerRight,
          child: Material(
            color: Colors.transparent,
            child: Container(
              width: 680,
              height: double.infinity,
              decoration: BoxDecoration(
                color: Colors.white,
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.18),
                    blurRadius: 24,
                    offset: const Offset(-4, 0),
                  ),
                ],
              ),
              child: AuditDetailFullPanel(
                audit: audit,
                enableEditing: true,
                initialTab: tab is num ? tab.toInt() : 0,
                onAuditChanged: (_) => changed = true,
                onTeacherDisputePressed: (a, {required readOnly}) async {
                  final updated = await openTeacherDisputeResolutionDialog(
                      dialogContext, a,
                      readOnly: readOnly);
                  if (updated != null) changed = true;
                  return updated;
                },
              ),
            ),
          ),
        );
      },
      transitionBuilder: (context, anim1, anim2, child) {
        return SlideTransition(
          position: Tween<Offset>(
            begin: const Offset(1.0, 0.0),
            end: Offset.zero,
          ).animate(
              CurvedAnimation(parent: anim1, curve: Curves.easeOutCubic)),
          child: child,
        );
      },
    );
    // The panel can write without telling us (e.g. evaluation submit), so
    // always refresh after it closes; [changed] only marks a known edit.
    _tell('reload', {'changed': changed});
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
