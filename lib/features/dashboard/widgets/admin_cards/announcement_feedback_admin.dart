import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import 'package:alluwalacademyadmin/core/models/announcement.dart';
import 'package:alluwalacademyadmin/core/services/announcement_service.dart';
import 'package:alluwalacademyadmin/core/widgets/announcement_feedback.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

const _accent = Color(0xFF0386FF);

/// For admins: the totals on an announcement and, on demand, every reply with
/// who wrote it. An admin can remove a reply.
class AnnouncementFeedbackAdmin extends StatefulWidget {
  const AnnouncementFeedbackAdmin({
    super.key,
    required this.item,
    this.api = const AnnouncementFeedbackApi(),
  });

  final Announcement item;
  final AnnouncementFeedbackApi api;

  @override
  State<AnnouncementFeedbackAdmin> createState() =>
      _AnnouncementFeedbackAdminState();
}

class _AnnouncementFeedbackAdminState extends State<AnnouncementFeedbackAdmin> {
  bool _open = false;
  List<AnnouncementReply>? _replies;
  int _removed = 0;
  String? _busyId;
  String? _error;

  int get _replyCount =>
      math.max(0, _replies?.length ?? widget.item.replyCount - _removed);

  Future<void> _toggle() async {
    setState(() => _open = !_open);
    if (!_open || _replies != null) return;
    final l10n = AppLocalizations.of(context)!;
    try {
      final rows = await widget.api.fetchReplies(widget.item.id);
      if (mounted) setState(() => _replies = rows);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _replies = const [];
        _error = announcementFeedbackError(
            l10n, e, l10n.announcementsRepliesLoadFailed);
      });
    }
  }

  Future<void> _remove(String replyId) async {
    final l10n = AppLocalizations.of(context)!;
    setState(() {
      _busyId = replyId;
      _error = null;
    });
    try {
      await widget.api.deleteReply(widget.item.id, replyId);
      if (!mounted) return;
      setState(() {
        _replies = _replies?.where((reply) => reply.id != replyId).toList();
        _removed++;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = announcementFeedbackError(
          l10n, e, l10n.announcementsAdminReplyDeleteFailed));
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  String _roleLabel(AppLocalizations l10n, String role) {
    switch (role) {
      case 'teacher':
        return l10n.roleTeacher;
      case 'student':
        return l10n.roleStudent;
      case 'parent':
        return l10n.roleParent;
      case 'admin':
        return l10n.announcementsReplyRoleAdmin;
      default:
        return '';
    }
  }

  @override
  Widget build(BuildContext context) {
    final counts = widget.item.reactionCounts;
    final replyCount = _replyCount;
    if (totalReactions(counts) == 0 && replyCount == 0 && !_open) {
      return const SizedBox.shrink();
    }
    final l10n = AppLocalizations.of(context)!;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (final reaction in announcementReactions)
                if ((counts[reaction.key] ?? 0) > 0)
                  AnnouncementReactionPill(
                    key: ValueKey('reaction-total-${reaction.key}'),
                    reaction: reaction,
                    count: counts[reaction.key] ?? 0,
                    height: 28,
                  ),
              if (replyCount > 0 || _open)
                TextButton.icon(
                  key: const ValueKey('replies-toggle'),
                  onPressed: _toggle,
                  style: TextButton.styleFrom(
                    foregroundColor: _accent,
                    visualDensity: VisualDensity.compact,
                    padding: const EdgeInsets.symmetric(horizontal: 10),
                    textStyle: GoogleFonts.inter(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  icon: const Icon(Icons.chat_bubble_outline_rounded, size: 14),
                  label: Text(l10n.announcementsReplyCount(replyCount)),
                ),
            ],
          ),
          if (_open) _buildReplies(l10n),
        ],
      ),
    );
  }

  Widget _buildReplies(AppLocalizations l10n) {
    final replies = _replies;
    final error = _error;
    final noteStyle = GoogleFonts.inter(
      fontSize: 12,
      fontWeight: FontWeight.w600,
      color: const Color(0xFF64748B),
    );
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0x0D000000)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (error != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text(
                error,
                style: GoogleFonts.inter(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFFB91C1C),
                ),
              ),
            ),
          if (replies == null)
            const LinearProgressIndicator(minHeight: 2)
          else if (replies.isEmpty)
            Text(l10n.announcementsNoReplies, style: noteStyle)
          else
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 280),
              child: SingleChildScrollView(
                child: Column(
                  children: [
                    for (final reply in replies)
                      AnnouncementReplyRow(
                        key: ValueKey('reply-${reply.id}'),
                        heading: _heading(l10n, reply),
                        text: reply.text,
                        deleting: _busyId == reply.id,
                        onDelete: () => _remove(reply.id),
                      ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }

  /// "Name · Role · when", the name standing out.
  InlineSpan _heading(AppLocalizations l10n, AnnouncementReply reply) {
    final details = [
      _roleLabel(l10n, reply.role),
      announcementReplyTime(context, reply.createdAt),
    ].where((part) => part.isNotEmpty);
    return TextSpan(
      text: reply.name.isEmpty ? l10n.roleUser : reply.name,
      style: GoogleFonts.inter(
        fontSize: 12,
        fontWeight: FontWeight.w700,
        color: const Color(0xFF0F172A),
      ),
      children: [
        for (final detail in details)
          TextSpan(
            text: ' · $detail',
            style: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: const Color(0xFF94A3B8),
            ),
          ),
      ],
    );
  }
}
