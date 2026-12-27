import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../../l10n/app_localizations.dart';
import '../models/announcement.dart';
import '../services/announcement_service.dart';

const _accent = Color(0xFF0386FF);

String announcementReactionLabel(AppLocalizations l10n, String key) {
  switch (key) {
    case 'like':
      return l10n.announcementsReactionLike;
    case 'love':
      return l10n.announcementsReactionLove;
    case 'dua':
      return l10n.announcementsReactionDua;
    case 'celebrate':
      return l10n.announcementsReactionCelebrate;
    default:
      return l10n.announcementsReactionClap;
  }
}

/// When a reply was written, as "Nov 26 2:30 PM" in the reader's language.
String announcementReplyTime(BuildContext context, DateTime? date) {
  if (date == null) return '';
  final locale = Localizations.localeOf(context).toString();
  return DateFormat.MMMd(locale).add_jm().format(date.toLocal());
}

/// What to say when a reaction or reply call was refused: the server's
/// sentence, in the reader's language where the app has it, else [fallback].
String announcementFeedbackError(
  AppLocalizations l10n,
  Object error,
  String fallback,
) {
  final message = AnnouncementService.serverMessage(error);
  if (message == null) return fallback;
  // The server words its refusals in English.
  final known = <String, String>{
    'This announcement is no longer available.': l10n.announcementsUnavailable,
    'This announcement is not addressed to you.':
        l10n.announcementsNotAddressed,
    'Write a reply first.': l10n.announcementsReplyEmpty,
    'A reply can be up to ${Announcement.replyMax} characters.':
        l10n.announcementsReplyTooLong(Announcement.replyMax),
    'You can send up to ${Announcement.repliesPerPerson} replies to one '
            'announcement.':
        l10n.announcementsReplyTooMany(Announcement.repliesPerPerson),
  };
  return known[message] ?? message;
}

/// One reaction with its total. With [onTap] it is a button; without, a tally.
class AnnouncementReactionPill extends StatelessWidget {
  const AnnouncementReactionPill({
    super.key,
    required this.reaction,
    required this.count,
    this.chosen = false,
    this.onTap,
    this.height = 32,
  });

  final AnnouncementReaction reaction;
  final int count;
  final bool chosen;
  final VoidCallback? onTap;
  final double height;

  @override
  Widget build(BuildContext context) {
    final label =
        announcementReactionLabel(AppLocalizations.of(context)!, reaction.key);
    final radius = BorderRadius.circular(999);
    final pill = Container(
      height: height,
      constraints: BoxConstraints(minWidth: height),
      padding: const EdgeInsets.symmetric(horizontal: 8),
      decoration: BoxDecoration(
        color: chosen ? const Color(0xFFEFF6FF) : Colors.white,
        borderRadius: radius,
        border: Border.all(color: chosen ? _accent : const Color(0x1A000000)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          ExcludeSemantics(
            child: Text(reaction.emoji, style: const TextStyle(fontSize: 14)),
          ),
          if (count > 0) ...[
            const SizedBox(width: 4),
            Text(
              '$count',
              style: GoogleFonts.inter(
                fontSize: 12,
                fontWeight: FontWeight.w700,
                color:
                    chosen ? const Color(0xFF1D4ED8) : const Color(0xFF334155),
              ),
            ),
          ],
        ],
      ),
    );
    return Tooltip(
      message: label,
      child: Semantics(
        label: label,
        button: onTap != null,
        selected: chosen,
        child: onTap == null
            ? pill
            : Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: onTap,
                  borderRadius: radius,
                  child: pill,
                ),
              ),
      ),
    );
  }
}

/// The reactions under an announcement and the reader's own replies.
/// A person has one reaction; pressing it again takes it back. Replies go to
/// the school's admins, so only the writer's own are listed here.
class AnnouncementFeedback extends StatefulWidget {
  const AnnouncementFeedback({
    super.key,
    required this.item,
    this.mine = MyAnnouncementFeedback.none,
    this.api = const AnnouncementFeedbackApi(),
  });

  final Announcement item;

  /// The reader's reaction and replies as the server has them.
  final MyAnnouncementFeedback mine;
  final AnnouncementFeedbackApi api;

  @override
  State<AnnouncementFeedback> createState() => _AnnouncementFeedbackState();
}

class _AnnouncementFeedbackState extends State<AnnouncementFeedback> {
  final _draft = TextEditingController();
  late Map<String, int> _counts = widget.item.reactionCounts;
  late String? _reaction = widget.mine.reaction;
  late List<MyAnnouncementReply> _replies = widget.mine.replies;
  bool _reacting = false;
  bool _open = false;
  bool _sending = false;
  String? _deletingId;
  String? _error;

  @override
  void initState() {
    super.initState();
    _draft.addListener(_onDraftChanged);
  }

  @override
  void dispose() {
    _draft.dispose();
    super.dispose();
  }

  // Send is only offered once there is something to send.
  void _onDraftChanged() => setState(() {});

  Future<void> _react(String key) async {
    if (_reacting) return;
    final previous = _reaction;
    final before = _counts;
    final next = previous == key ? null : key;
    setState(() {
      _reacting = true;
      _reaction = next;
      _counts = countsAfterReaction(before, previous, next);
    });
    try {
      await widget.api.react(widget.item.id, next);
    } catch (_) {
      // Not saved: show what the server still has.
      if (mounted) {
        setState(() {
          _reaction = previous;
          _counts = before;
        });
      }
    } finally {
      if (mounted) setState(() => _reacting = false);
    }
  }

  String _problemText(AppLocalizations l10n, AnnouncementReplyProblem problem) {
    switch (problem) {
      case AnnouncementReplyProblem.empty:
        return l10n.announcementsReplyEmpty;
      case AnnouncementReplyProblem.tooLong:
        return l10n.announcementsReplyTooLong(Announcement.replyMax);
      case AnnouncementReplyProblem.tooMany:
        return l10n.announcementsReplyTooMany(Announcement.repliesPerPerson);
    }
  }

  Future<void> _send() async {
    final l10n = AppLocalizations.of(context)!;
    final problem = replyProblem(_draft.text, _replies.length);
    if (problem != null) {
      setState(() => _error = _problemText(l10n, problem));
      return;
    }
    final body = _draft.text.trim();
    setState(() {
      _sending = true;
      _error = null;
    });
    try {
      final sent = await widget.api.reply(widget.item.id, body);
      if (!mounted) return;
      setState(() => _replies = [..._replies, sent]);
      _draft.clear();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = announcementFeedbackError(
          l10n, e, l10n.announcementsReplySendFailed));
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _delete(String replyId) async {
    final l10n = AppLocalizations.of(context)!;
    setState(() {
      _deletingId = replyId;
      _error = null;
    });
    try {
      await widget.api.deleteReply(widget.item.id, replyId);
      if (!mounted) return;
      setState(() =>
          _replies = _replies.where((reply) => reply.id != replyId).toList());
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = announcementFeedbackError(
          l10n, e, l10n.announcementsReplyDeleteFailed));
    } finally {
      if (mounted) setState(() => _deletingId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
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
                Opacity(
                  opacity: _reacting ? 0.7 : 1,
                  child: AnnouncementReactionPill(
                    key: ValueKey('reaction-${reaction.key}'),
                    reaction: reaction,
                    count: _counts[reaction.key] ?? 0,
                    chosen: _reaction == reaction.key,
                    onTap: () => _react(reaction.key),
                  ),
                ),
              TextButton.icon(
                key: const ValueKey('reply-toggle'),
                onPressed: () => setState(() => _open = !_open),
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
                label: Text(
                  _replies.isEmpty
                      ? l10n.announcementsReply
                      : l10n.announcementsYourReplies(_replies.length),
                ),
              ),
            ],
          ),
          if (_open) _buildReplies(l10n),
        ],
      ),
    );
  }

  Widget _buildReplies(AppLocalizations l10n) {
    final error = _error;
    return Container(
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
          for (final reply in _replies)
            AnnouncementReplyRow(
              key: ValueKey('reply-${reply.id}'),
              text: reply.text,
              caption: announcementReplyTime(context, reply.createdAt),
              deleting: _deletingId == reply.id,
              onDelete: () => _delete(reply.id),
            ),
          if (_replies.isNotEmpty) const SizedBox(height: 2),
          TextField(
            controller: _draft,
            maxLength: Announcement.replyMax,
            minLines: 2,
            maxLines: 5,
            keyboardType: TextInputType.multiline,
            textCapitalization: TextCapitalization.sentences,
            style: GoogleFonts.inter(
              fontSize: 13,
              color: const Color(0xFF0F172A),
            ),
            decoration: InputDecoration(
              hintText: l10n.announcementsWriteReply,
              counterText: '',
              isDense: true,
              contentPadding: const EdgeInsets.all(8),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(8),
              ),
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text(
                  l10n.announcementsReplyAudienceNote,
                  style: GoogleFonts.inter(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: const Color(0xFF94A3B8),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton(
                key: const ValueKey('reply-send'),
                onPressed:
                    _sending || _draft.text.trim().isEmpty ? null : _send,
                style: FilledButton.styleFrom(
                  backgroundColor: _accent,
                  disabledBackgroundColor: const Color(0xFF93C5FD),
                  disabledForegroundColor: Colors.white,
                  visualDensity: VisualDensity.compact,
                  textStyle: GoogleFonts.inter(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                child: Text(
                  _sending
                      ? l10n.announcementsReplySending
                      : l10n.announcementsReplySend,
                ),
              ),
            ],
          ),
          if (error != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                error,
                style: GoogleFonts.inter(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFFB91C1C),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// One reply: an optional heading (who wrote it), the text, an optional
/// caption (when), and the button that deletes it.
class AnnouncementReplyRow extends StatelessWidget {
  const AnnouncementReplyRow({
    super.key,
    required this.text,
    required this.deleting,
    required this.onDelete,
    this.heading,
    this.caption = '',
  });

  final String text;
  final bool deleting;
  final VoidCallback onDelete;
  final InlineSpan? heading;
  final String caption;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final heading = this.heading;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 6),
      padding: const EdgeInsetsDirectional.fromSTEB(10, 8, 4, 8),
      decoration: BoxDecoration(
        color: const Color(0xFFF1F5F9),
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (heading != null)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 2),
                    child: Text.rich(heading),
                  ),
                Text(
                  text,
                  style: GoogleFonts.inter(
                    fontSize: 13,
                    height: 1.4,
                    color: const Color(0xFF334155),
                  ),
                ),
                if (caption.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 2),
                    child: Text(
                      caption,
                      style: GoogleFonts.inter(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFF94A3B8),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          SizedBox(
            width: 32,
            height: 32,
            child: deleting
                ? const Padding(
                    padding: EdgeInsets.all(9),
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : IconButton(
                    tooltip: l10n.announcementsDeleteReply,
                    padding: EdgeInsets.zero,
                    onPressed: onDelete,
                    icon: const Icon(Icons.delete_outline_rounded,
                        size: 16, color: Color(0xFF94A3B8)),
                  ),
          ),
        ],
      ),
    );
  }
}
