import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:alluwalacademyadmin/core/models/announcement.dart';

final _now = DateTime.utc(2026, 11, 26, 12);
DateTime _day(int offset) => _now.add(Duration(days: offset));

Announcement _item(
  String id, {
  bool pinned = false,
  DateTime? createdAt,
  bool noCreatedAt = false,
  DateTime? expiresAt,
  bool published = true,
  List<String> audience = Announcement.roles,
}) =>
    Announcement(
      id: id,
      title: 'Title $id',
      body: '',
      audience: audience,
      pinned: pinned,
      expiresAt: expiresAt,
      createdAt: noCreatedAt ? null : (createdAt ?? _day(-1)),
      createdByName: '',
      published: published,
    );

void main() {
  test('parses a document and keeps line breaks in the body', () {
    final item = Announcement.fromMap('a1', {
      'title': '  Bayana update ',
      'body': 'Line one\nLine two\n',
      'audience': ['Parent', 'teacher', 'circle_member', 'parent'],
      'pinned': true,
      'expires_at': Timestamp.fromDate(_day(3)),
      'created_at': Timestamp.fromDate(_day(-2)),
      'created_by_name': 'Office',
      'status': 'published',
    })!;
    expect(item.title, 'Bayana update');
    expect(item.body, 'Line one\nLine two');
    expect(item.audience, ['teacher', 'parent']);
    expect(item.pinned, isTrue);
    expect(item.expiresAt!.isAtSameMomentAs(_day(3)), isTrue);
    expect(item.published, isTrue);
  });

  test('drops a document without a title; unknown status is not published', () {
    expect(Announcement.fromMap('x', {'body': 'no title'}), isNull);
    expect(
        Announcement.fromMap('y', {'title': 't', 'status': 'draft'})!.published,
        isFalse);
  });

  test('expired and archived announcements are not active', () {
    expect(_item('open').isActive(_now), isTrue);
    expect(_item('future', expiresAt: _day(1)).isActive(_now), isTrue);
    expect(_item('past', expiresAt: _day(-1)).isActive(_now), isFalse);
    expect(_item('now', expiresAt: _now).isActive(_now), isFalse);
    expect(_item('gone', published: false).isActive(_now), isFalse);
  });

  test('lists pinned first, then newest first, for the given role only', () {
    final list = activeAnnouncements([
      _item('old', createdAt: _day(-5)),
      _item('new', createdAt: _day(-1)),
      _item('pinnedOld', pinned: true, createdAt: _day(-9)),
      _item('pinnedNew', pinned: true, createdAt: _day(-3)),
      _item('parentsOnly', audience: ['parent'], createdAt: _day(0)),
      _item('expired', expiresAt: _day(-1)),
      _item('undated', noCreatedAt: true),
    ], 'teacher', _now);
    expect(list.map((e) => e.id),
        ['pinnedNew', 'pinnedOld', 'new', 'old', 'undated']);
  });

  test('pops up the newest unseen pinned announcement', () {
    final list = activeAnnouncements([
      _item('plain'),
      _item('p1', pinned: true, createdAt: _day(-4)),
      _item('p2', pinned: true, createdAt: _day(-2)),
    ], 'student', _now);
    expect(nextUnseenPinned(list, {})?.id, 'p2');
    expect(nextUnseenPinned(list, {'p2'})?.id, 'p1');
    expect(nextUnseenPinned(list, {'p1', 'p2'}), isNull);
  });

  test('a draft needs a title, a message and at least one group, within limits',
      () {
    AnnouncementDraftProblem? check(
            String title, String body, List<String> audience) =>
        announcementDraftProblem(title: title, body: body, audience: audience);
    expect(check(' ', 'm', ['teacher']), AnnouncementDraftProblem.titleMissing);
    expect(check('x' * 121, 'm', ['teacher']),
        AnnouncementDraftProblem.titleTooLong);
    expect(check('t', '  ', ['teacher']), AnnouncementDraftProblem.bodyMissing);
    expect(check('t', 'x' * 2001, ['teacher']),
        AnnouncementDraftProblem.bodyTooLong);
    expect(check('t', 'm', []), AnnouncementDraftProblem.noAudience);
    expect(check('t', 'm', ['circle_member']),
        AnnouncementDraftProblem.noAudience);
    expect(check('x' * 120, 'x' * 2000, ['parent']), isNull);
  });

  test(
      'reaction totals read from the announcement; missing, negative or '
      'unknown values are zero', () {
    final parsed = Announcement.fromMap('a1', {
      'title': 'T',
      'status': 'published',
      'reaction_counts': {
        'like': 3,
        'love': -1,
        'dua': '2',
        'angry': 9,
        'clap': 1.9,
      },
      'reply_count': 4,
    })!;
    expect(parsed.reactionCounts,
        {'like': 3, 'love': 0, 'dua': 0, 'celebrate': 0, 'clap': 1});
    expect(parsed.replyCount, 4);
    expect(totalReactions(parsed.reactionCounts), 4);

    final bare = Announcement.fromMap('a2', {'title': 'T'})!;
    expect(totalReactions(bare.reactionCounts), 0);
    expect(bare.reactionCounts.keys,
        ['like', 'love', 'dua', 'celebrate', 'clap']);
    expect(bare.replyCount, 0);
    expect(
        Announcement.fromMap('a3', {'title': 'T', 'reply_count': -2})!
            .replyCount,
        0);
  });

  test('an announcement built without totals has none', () {
    final item = _item('plain');
    expect(totalReactions(item.reactionCounts), 0);
    expect(item.replyCount, 0);
    expect(countsAfterReaction(item.reactionCounts, null, 'like')['like'], 1);
  });

  test('the five reactions are the ones the server stores, in order', () {
    expect(announcementReactions.map((reaction) => reaction.key),
        ['like', 'love', 'dua', 'celebrate', 'clap']);
    expect(announcementReactions.map((reaction) => reaction.emoji),
        ['👍', '❤️', '🤲', '🎉', '👏']);
    expect(isReactionKey('dua'), isTrue);
    expect(isReactionKey('angry'), isFalse);
    expect(isReactionKey(null), isFalse);
  });

  test(
      "one person's reaction moves, is taken back, and never drives a total "
      'below zero', () {
    final start = reactionCountsOf({'like': 2});
    final liked = countsAfterReaction(start, null, 'like');
    expect(liked['like'], 3);
    final moved = countsAfterReaction(liked, 'like', 'dua');
    expect([moved['like'], moved['dua']], [2, 1]);
    final none = countsAfterReaction(moved, 'dua', null);
    expect([none['like'], none['dua']], [2, 0]);
    expect(countsAfterReaction(none, 'dua', null)['dua'], 0);
    expect(identical(countsAfterReaction(start, 'like', 'like'), start), isTrue);
    expect(start['like'], 2);
  });

  test(
      "a person's own feedback keeps a known reaction and well-formed replies "
      'only', () {
    final mine = parseMyFeedback({
      'reaction': 'celebrate',
      'replies': [
        {
          'id': 'r1',
          'text': ' Thank you ',
          'created_at_ms': DateTime.utc(2026, 11, 26).millisecondsSinceEpoch,
        },
        {'id': '', 'text': 'no id'},
        {'id': 'r3', 'text': '  '},
        'junk',
      ],
    });
    expect(mine.reaction, 'celebrate');
    expect(mine.replies.map((reply) => [reply.id, reply.text]), [
      ['r1', 'Thank you'],
    ]);
    expect(mine.replies.first.createdAt!.toUtc().toIso8601String(),
        '2026-11-26T00:00:00.000Z');

    final unknown = parseMyFeedback({'reaction': 'angry'});
    expect(unknown.reaction, isNull);
    expect(unknown.replies, isEmpty);
    expect(MyAnnouncementFeedback.none.reaction, isNull);
    expect(MyAnnouncementFeedback.none.replies, isEmpty);
  });

  test('an admin reads a reply with who wrote it; an empty one is dropped', () {
    final reply = parseAnnouncementReply('r1', {
      'uid': 'u1',
      'name': '',
      'role': 'Parent',
      'text': ' Noted ',
      'created_at': Timestamp.fromDate(_day(-1)),
    })!;
    expect([reply.id, reply.uid, reply.name, reply.role, reply.text],
        ['r1', 'u1', '', 'parent', 'Noted']);
    expect(reply.createdAt!.isAtSameMomentAs(_day(-1)), isTrue);
    expect(parseAnnouncementReply('r2', {'uid': 'u1', 'text': '   '}), isNull);
    expect(parseAnnouncementReply('r3', {'uid': 'u1'}), isNull);
  });

  test('a reply needs text, fits the limit and stops at ten per person', () {
    expect(replyProblem('  ', 0), AnnouncementReplyProblem.empty);
    expect(replyProblem('x' * 1001, 0), AnnouncementReplyProblem.tooLong);
    expect(replyProblem('Thanks', 10), AnnouncementReplyProblem.tooMany);
    expect(replyProblem('Thanks', 9), isNull);
    expect(replyProblem('x' * 1000, 0), isNull);
  });
}
