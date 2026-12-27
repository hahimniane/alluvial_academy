import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../../../core/utils/app_logger.dart';
import '../../../l10n/app_localizations.dart';
import '../services/pause_request_service.dart';
import '../services/pause_requests.dart';
import '../widgets/pause_request_widgets.dart';

/// Teachers' requests to pause upcoming classes. Approving pauses exactly the
/// classes the request names; a paused class can be put back while it is
/// still ahead.
class PauseRequestsScreen extends StatefulWidget {
  /// Reads the waiting and approved requests. Tests pass their own.
  final Future<PauseReviewQueue> Function()? loader;

  /// Sends a decision to the server. Tests pass their own.
  final Future<PauseReviewResult> Function({
    required String requestId,
    required PauseDecision decision,
    String reason,
  })? reviewer;

  /// Called after a decision changed a class.
  final VoidCallback? onChanged;

  const PauseRequestsScreen({
    super.key,
    this.loader,
    this.reviewer,
    this.onChanged,
  });

  @override
  State<PauseRequestsScreen> createState() => _PauseRequestsScreenState();
}

class _PauseRequestsScreenState extends State<PauseRequestsScreen> {
  List<PauseRequest>? _pending;
  List<PauseRequest> _approved = const [];
  bool _loadFailed = false;
  String? _busyId;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh() async {
    try {
      final queue =
          await (widget.loader ?? PauseRequestService.loadForReview)();
      if (!mounted) return;
      setState(() {
        _pending = queue.pending;
        _approved = queue.approved.where(PauseRequests.canLiftPause).toList();
        _loadFailed = false;
      });
    } catch (e) {
      AppLogger.error('Error loading pause requests: $e');
      if (!mounted) return;
      setState(() {
        _pending = const [];
        _approved = const [];
        _loadFailed = true;
      });
    }
  }

  /// Sends one decision, says what it did, and reads the lists again.
  Future<void> _run(
    PauseRequest request,
    PauseDecision decision,
    String Function(AppLocalizations l10n, PauseReviewResult result) done, {
    String reason = '',
  }) async {
    final l10n = AppLocalizations.of(context)!;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busyId = request.id);
    try {
      final result = await (widget.reviewer ?? PauseRequestService.review)(
        requestId: request.id,
        decision: decision,
        reason: reason,
      );
      messenger.showSnackBar(
        SnackBar(
          content: Text(done(l10n, result)),
          backgroundColor: const Color(0xFF166534),
        ),
      );
      widget.onChanged?.call();
      await _refresh();
    } catch (e) {
      AppLogger.error('Error reviewing pause request: $e');
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            PauseRequestService.serverMessage(e) ??
                l10n.pauseRequestUpdateFailed,
          ),
          backgroundColor: Colors.red,
        ),
      );
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  Future<void> _approve(PauseRequest request) => _run(
        request,
        PauseDecision.approve,
        (l10n, result) {
          final paused = l10n.pausePausedResult(result.pausedShiftIds.length);
          return result.skipped > 0
              ? '$paused ${l10n.pauseSkippedResult(result.skipped)}'
              : paused;
        },
      );

  Future<void> _lift(PauseRequest request) => _run(
        request,
        PauseDecision.resume,
        (l10n, result) =>
            l10n.pauseResumedResult(result.resumedShiftIds.length),
      );

  Future<void> _decline(PauseRequest request) async {
    final l10n = AppLocalizations.of(context)!;
    final reasonController = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.declineRequest),
        content: TextField(
          controller: reasonController,
          decoration: InputDecoration(
            hintText: l10n.declineReasonHint,
            labelText: l10n.declineReason,
          ),
          maxLines: 2,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text(l10n.commonCancel),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFFDC2626),
              foregroundColor: Colors.white,
            ),
            child: Text(l10n.declineRequest),
          ),
        ],
      ),
    );
    final reason = reasonController.text.trim();
    if (confirmed != true || !mounted) return;
    await _run(
      request,
      PauseDecision.decline,
      (l10n, _) => l10n.pauseRequestDeclinedDone,
      reason: reason,
    );
  }

  String _when(AppLocalizations l10n, DateTime? start, DateTime? end) {
    if (start == null) return l10n.pauseNoTimeGiven;
    final locale = l10n.localeName;
    final time = DateFormat.jm(locale);
    final day = DateFormat('EEE, MMM d, yyyy', locale).format(start.toLocal());
    final from = time.format(start.toLocal());
    final to = end == null ? '' : ' – ${time.format(end.toLocal())}';
    return '$day • $from$to';
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final pending = _pending;

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              l10n.pauseRequestsTitle,
              style:
                  GoogleFonts.inter(fontWeight: FontWeight.w700, fontSize: 18),
            ),
            Text(
              l10n.pauseTimesShownIn(DateTime.now().timeZoneName),
              style: GoogleFonts.inter(
                fontSize: 12,
                color: const Color(0xFF64748B),
              ),
            ),
          ],
        ),
      ),
      body: pending == null
          ? const Center(child: CircularProgressIndicator())
          : Align(
              alignment: Alignment.topCenter,
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 720),
                child: ListView(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 16, vertical: 20),
                  children: [
                    if (_loadFailed)
                      _buildLoadError(l10n)
                    else if (pending.isEmpty)
                      _buildNoneWaiting(l10n)
                    else
                      for (final request in pending) ...[
                        _buildCard(
                          l10n,
                          request,
                          request.classes,
                          _buildWaitingActions(l10n, request),
                        ),
                        const SizedBox(height: 12),
                      ],
                    if (_approved.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Text(
                        l10n.pausePausedNow,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: const Color(0xFF1F2937),
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        l10n.pausePausedNowHint,
                        style: GoogleFonts.inter(
                          fontSize: 12,
                          color: const Color(0xFF64748B),
                        ),
                      ),
                      const SizedBox(height: 12),
                      for (final request in _approved) ...[
                        _buildCard(
                          l10n,
                          request,
                          PauseRequests.pausedClasses(request),
                          _buildPausedActions(l10n, request),
                        ),
                        const SizedBox(height: 12),
                      ],
                    ],
                  ],
                ),
              ),
            ),
    );
  }

  Widget _buildLoadError(AppLocalizations l10n) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: const Color(0xFFFEF2F2),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFFECACA)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              l10n.pauseRequestsLoadFailed,
              style: GoogleFonts.inter(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: const Color(0xFF991B1B),
              ),
            ),
          ),
          TextButton(
            onPressed: () {
              setState(() => _pending = null);
              _refresh();
            },
            child: Text(l10n.commonRetry),
          ),
        ],
      ),
    );
  }

  Widget _buildNoneWaiting(AppLocalizations l10n) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 32),
      child: Column(
        children: [
          const Icon(Icons.check_circle_outline,
              size: 40, color: Color(0xFF10B981)),
          const SizedBox(height: 8),
          Text(
            l10n.pauseRequestsNoneWaiting,
            textAlign: TextAlign.center,
            style: GoogleFonts.inter(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: const Color(0xFF64748B),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCard(
    AppLocalizations l10n,
    PauseRequest request,
    List<PauseRequestClass> classes,
    Widget actions,
  ) {
    return Card(
      key: ValueKey('pause-request-${request.id}'),
      margin: EdgeInsets.zero,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: Color(0xFFE2E8F0)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    request.teacherName.isEmpty
                        ? l10n.pauseTeacherFallback
                        : request.teacherName,
                    style: GoogleFonts.inter(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: const Color(0xFF1E293B),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Flexible(
                  child: Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF3C7),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      pauseReasonLabel(l10n, request.reasonCategory),
                      style: GoogleFonts.inter(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFF92400E),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            for (final item in classes)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(bottom: 6),
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                decoration: BoxDecoration(
                  color: const Color(0xFFF1F5F9),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      _when(l10n, item.start, item.end),
                      style: GoogleFonts.inter(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFF1E293B),
                      ),
                    ),
                    Text(
                      [
                        item.title.isEmpty
                            ? l10n.pauseClassFallback
                            : item.title,
                        if (item.studentNames.isNotEmpty)
                          item.studentNames.join(', '),
                      ].join(' • '),
                      style: GoogleFonts.inter(
                        fontSize: 12,
                        color: const Color(0xFF475569),
                      ),
                    ),
                  ],
                ),
              ),
            if (request.notes.isNotEmpty) ...[
              const SizedBox(height: 2),
              Text(
                request.notes,
                style: GoogleFonts.inter(
                  fontSize: 12,
                  fontStyle: FontStyle.italic,
                  color: const Color(0xFF64748B),
                ),
              ),
            ],
            const SizedBox(height: 12),
            if (_busyId == request.id)
              const Center(
                child: SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              )
            else
              actions,
          ],
        ),
      ),
    );
  }

  Widget _buildWaitingActions(AppLocalizations l10n, PauseRequest request) {
    final textStyle =
        GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w600);
    const padding = EdgeInsets.symmetric(horizontal: 12, vertical: 8);
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        ElevatedButton.icon(
          onPressed: _busyId == null ? () => _approve(request) : null,
          icon: const Icon(Icons.check, size: 16),
          label: Text(l10n.pauseApproveAndPause),
          style: ElevatedButton.styleFrom(
            backgroundColor: const Color(0xFF10B981),
            foregroundColor: Colors.white,
            padding: padding,
            textStyle: textStyle,
          ),
        ),
        OutlinedButton.icon(
          onPressed: _busyId == null ? () => _decline(request) : null,
          icon: const Icon(Icons.close, size: 16),
          label: Text(l10n.declineRequest),
          style: OutlinedButton.styleFrom(
            foregroundColor: const Color(0xFFDC2626),
            padding: padding,
            textStyle: textStyle,
          ),
        ),
      ],
    );
  }

  Widget _buildPausedActions(AppLocalizations l10n, PauseRequest request) {
    return Wrap(
      spacing: 12,
      runSpacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        OutlinedButton.icon(
          onPressed: _busyId == null ? () => _lift(request) : null,
          icon: const Icon(Icons.undo, size: 16),
          label: Text(l10n.pausePutBack),
          style: OutlinedButton.styleFrom(
            foregroundColor: const Color(0xFF0386FF),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            textStyle:
                GoogleFonts.inter(fontSize: 12, fontWeight: FontWeight.w600),
          ),
        ),
        if (request.reviewedByName.isNotEmpty)
          Text(
            l10n.pauseApprovedBy(request.reviewedByName),
            style: GoogleFonts.inter(
              fontSize: 12,
              color: const Color(0xFF64748B),
            ),
          ),
      ],
    );
  }
}
