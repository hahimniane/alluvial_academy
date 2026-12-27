import 'dart:math' as math;

import 'package:cloud_firestore/cloud_firestore.dart';

/// A school announcement (Firestore `announcements`), shown on the teacher,
/// student, parent and admin home screens. Mirrors apps/web/src/lib/announcements.ts.
class Announcement {
  const Announcement({
    required this.id,
    required this.title,
    required this.body,
    required this.audience,
    required this.pinned,
    required this.expiresAt,
    required this.createdAt,
    required this.createdByName,
    required this.published,
    this.reactionCounts = const {},
    this.replyCount = 0,
  });

  static const roles = ['teacher', 'student', 'parent', 'admin'];
  static const titleMax = 120;
  static const bodyMax = 2000;
  static const replyMax = 1000;

  /// The most replies one person can send to one announcement.
  static const repliesPerPerson = 10;

  final String id;
  final String title;
  final String body;
  final List<String> audience;
  final bool pinned;
  final DateTime? expiresAt;
  final DateTime? createdAt;
  final String createdByName;
  final bool published;

  /// How many people chose each reaction, by reaction key.
  final Map<String, int> reactionCounts;
  final int replyCount;

  /// A document as an Announcement, or null when it has no title.
  static Announcement? fromMap(String id, Map<String, dynamic> data) {
    final title = _text(data['title']);
    if (title.isEmpty) return null;
    final body = data['body'];
    return Announcement(
      id: id,
      title: title,
      body: body is String ? body.trim() : '',
      audience: audienceOf(data['audience']),
      pinned: data['pinned'] == true,
      expiresAt: _date(data['expires_at']),
      createdAt: _date(data['created_at']),
      createdByName: _text(data['created_by_name']),
      published: data['status'] == 'published',
      reactionCounts: reactionCountsOf(data['reaction_counts']),
      replyCount: _count(data['reply_count']),
    );
  }

  static List<String> audienceOf(Object? value) {
    if (value is! List) return const [];
    final wanted = value.map((e) => _text(e).toLowerCase()).toSet();
    return roles.where(wanted.contains).toList();
  }

  bool isActive(DateTime now) {
    if (!published) return false;
    final end = expiresAt;
    return end == null || end.isAfter(now);
  }

  static String _text(Object? value) => value is String ? value.trim() : '';

  static DateTime? _date(Object? value) {
    if (value is Timestamp) return value.toDate();
    if (value is DateTime) return value;
    if (value is num && value.isFinite) {
      return DateTime.fromMillisecondsSinceEpoch(value.toInt());
    }
    return null;
  }

  static int _count(Object? value) =>
      value is num && value.isFinite && value > 0 ? value.floor() : 0;
}

/// A reaction a person can leave on an announcement. One per person; the key
/// is what the server stores.
class AnnouncementReaction {
  const AnnouncementReaction(this.key, this.emoji);

  final String key;
  final String emoji;
}

const announcementReactions = [
  AnnouncementReaction('like', '👍'),
  AnnouncementReaction('love', '❤️'),
  AnnouncementReaction('dua', '🤲'),
  AnnouncementReaction('celebrate', '🎉'),
  AnnouncementReaction('clap', '👏'),
];

bool isReactionKey(Object? value) =>
    announcementReactions.any((reaction) => reaction.key == value);

/// The totals stored on the announcement; anything missing or negative reads
/// as zero.
Map<String, int> reactionCountsOf(Object? value) {
  final source = value is Map ? value : const {};
  return {
    for (final reaction in announcementReactions)
      reaction.key: Announcement._count(source[reaction.key]),
  };
}

/// The totals after one person moves from [previous] to [next] (null is no
/// reaction).
Map<String, int> countsAfterReaction(
  Map<String, int> counts,
  String? previous,
  String? next,
) {
  if (previous == next) return counts;
  final result = Map<String, int>.of(counts);
  if (previous != null) {
    result[previous] = math.max(0, (result[previous] ?? 0) - 1);
  }
  if (next != null) result[next] = (result[next] ?? 0) + 1;
  return result;
}

int totalReactions(Map<String, int> counts) => announcementReactions.fold(
    0, (total, reaction) => total + (counts[reaction.key] ?? 0));

/// One of a person's own replies to an announcement.
class MyAnnouncementReply {
  const MyAnnouncementReply({
    required this.id,
    required this.text,
    required this.createdAt,
  });

  final String id;
  final String text;
  final DateTime? createdAt;
}

/// A person's own reaction and replies on one announcement
/// (`users/{uid}/announcement_feedback/{id}`).
class MyAnnouncementFeedback {
  const MyAnnouncementFeedback({this.reaction, this.replies = const []});

  static const none = MyAnnouncementFeedback();

  final String? reaction;
  final List<MyAnnouncementReply> replies;
}

MyAnnouncementFeedback parseMyFeedback(Map<String, dynamic> data) {
  final entries = data['replies'];
  final replies = <MyAnnouncementReply>[];
  for (final entry in entries is List ? entries : const []) {
    if (entry is! Map) continue;
    final id = Announcement._text(entry['id']);
    final text = Announcement._text(entry['text']);
    if (id.isEmpty || text.isEmpty) continue;
    replies.add(MyAnnouncementReply(
      id: id,
      text: text,
      createdAt: Announcement._date(entry['created_at_ms']),
    ));
  }
  final reaction = data['reaction'];
  return MyAnnouncementFeedback(
    reaction: isReactionKey(reaction) ? reaction as String : null,
    replies: replies,
  );
}

/// A reply as an admin reads it (`announcements/{id}/replies`).
class AnnouncementReply {
  const AnnouncementReply({
    required this.id,
    required this.uid,
    required this.name,
    required this.role,
    required this.text,
    required this.createdAt,
  });

  final String id;
  final String uid;

  /// Empty when the reply carries no name.
  final String name;
  final String role;
  final String text;
  final DateTime? createdAt;
}

/// A reply document, or null when it has no text.
AnnouncementReply? parseAnnouncementReply(
  String id,
  Map<String, dynamic> data,
) {
  final text = Announcement._text(data['text']);
  if (text.isEmpty) return null;
  return AnnouncementReply(
    id: id,
    uid: Announcement._text(data['uid']),
    name: Announcement._text(data['name']),
    role: Announcement._text(data['role']).toLowerCase(),
    text: text,
    createdAt: Announcement._date(data['created_at']),
  );
}

/// Why a reply cannot be sent yet, or null when it can.
enum AnnouncementReplyProblem { empty, tooLong, tooMany }

AnnouncementReplyProblem? replyProblem(String body, int sentSoFar) {
  final trimmed = body.trim();
  if (trimmed.isEmpty) return AnnouncementReplyProblem.empty;
  if (trimmed.length > Announcement.replyMax) {
    return AnnouncementReplyProblem.tooLong;
  }
  if (sentSoFar >= Announcement.repliesPerPerson) {
    return AnnouncementReplyProblem.tooMany;
  }
  return null;
}

/// Published, unexpired, addressed to [role]; pinned first, then newest first.
List<Announcement> activeAnnouncements(
  Iterable<Announcement> items,
  String role,
  DateTime now,
) {
  final list = items
      .where((item) => item.isActive(now) && item.audience.contains(role))
      .toList();
  list.sort((a, b) {
    if (a.pinned != b.pinned) return a.pinned ? -1 : 1;
    final aTime = a.createdAt?.millisecondsSinceEpoch ?? 0;
    final bTime = b.createdAt?.millisecondsSinceEpoch ?? 0;
    return bTime.compareTo(aTime);
  });
  return list;
}

/// The pinned announcement to pop up: the newest pinned one not yet seen.
Announcement? nextUnseenPinned(
  List<Announcement> active,
  Set<String> seenIds,
) {
  for (final item in active) {
    if (item.pinned && !seenIds.contains(item.id)) return item;
  }
  return null;
}

/// Why an announcement draft cannot be sent yet, or null when it can.
enum AnnouncementDraftProblem {
  titleMissing,
  titleTooLong,
  bodyMissing,
  bodyTooLong,
  noAudience
}

AnnouncementDraftProblem? announcementDraftProblem({
  required String title,
  required String body,
  required Iterable<String> audience,
}) {
  final cleanTitle = title.trim();
  final cleanBody = body.trim();
  if (cleanTitle.isEmpty) return AnnouncementDraftProblem.titleMissing;
  if (cleanTitle.length > Announcement.titleMax) {
    return AnnouncementDraftProblem.titleTooLong;
  }
  if (cleanBody.isEmpty) return AnnouncementDraftProblem.bodyMissing;
  if (cleanBody.length > Announcement.bodyMax) {
    return AnnouncementDraftProblem.bodyTooLong;
  }
  if (!audience.any(Announcement.roles.contains)) {
    return AnnouncementDraftProblem.noAudience;
  }
  return null;
}
