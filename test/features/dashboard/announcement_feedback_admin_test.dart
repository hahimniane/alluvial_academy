import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

import 'package:alluwalacademyadmin/core/models/announcement.dart';
import 'package:alluwalacademyadmin/core/services/announcement_service.dart';
import 'package:alluwalacademyadmin/core/widgets/announcement_feedback.dart';
import 'package:alluwalacademyadmin/features/dashboard/widgets/admin_cards/announcement_feedback_admin.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

/// Stands in for the server: hands out the replies and records deletions.
class _FakeApi extends AnnouncementFeedbackApi {
  _FakeApi(this.replies);

  final List<AnnouncementReply> replies;
  final deleted = <String>[];
  int loads = 0;
  Object? loadFailure;
  Object? deleteFailure;

  @override
  Future<List<AnnouncementReply>> fetchReplies(String announcementId) async {
    loads++;
    final error = loadFailure;
    if (error != null) throw error;
    return replies;
  }

  @override
  Future<void> deleteReply(String announcementId, String replyId) async {
    deleted.add(replyId);
    final error = deleteFailure;
    if (error != null) throw error;
  }
}

Announcement _item({
  Map<String, int> counts = const {},
  int replyCount = 0,
}) =>
    Announcement(
      id: 'a1',
      title: 'Bayana update',
      body: 'Starts Friday.',
      audience: Announcement.roles,
      pinned: false,
      expiresAt: null,
      createdAt: DateTime(2026, 11, 20),
      createdByName: 'School office',
      published: true,
      reactionCounts: reactionCountsOf(counts),
      replyCount: replyCount,
    );

AnnouncementReply _reply(
  String id, {
  String name = 'Reader One',
  String role = 'parent',
  String text = 'Noted, thank you.',
}) =>
    AnnouncementReply(
      id: id,
      uid: 'u-$id',
      name: name,
      role: role,
      text: text,
      createdAt: DateTime(2026, 11, 26, 14, 30),
    );

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  Future<_FakeApi> pump(
    WidgetTester tester, {
    Map<String, int> counts = const {},
    int replyCount = 0,
    List<AnnouncementReply> replies = const [],
    Locale locale = const Locale('en'),
    _FakeApi? api,
  }) async {
    final fake = api ?? _FakeApi(replies);
    tester.view.physicalSize = const Size(800, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        locale: locale,
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: SingleChildScrollView(
            child: AnnouncementFeedbackAdmin(
              item: _item(counts: counts, replyCount: replyCount),
              api: fake,
            ),
          ),
        ),
      ),
    );
    return fake;
  }

  Future<void> open(WidgetTester tester) async {
    await tester.tap(find.byKey(const ValueKey('replies-toggle')));
    await tester.pumpAndSettle();
  }

  testWidgets('an announcement nobody answered shows nothing', (tester) async {
    await pump(tester);
    expect(find.byType(AnnouncementReactionPill), findsNothing);
    expect(find.byKey(const ValueKey('replies-toggle')), findsNothing);
    expect(find.byType(Text), findsNothing);
  });

  testWidgets('shows only the reactions somebody chose, with their totals',
      (tester) async {
    await pump(tester, counts: {'like': 4, 'clap': 1});

    expect(find.byType(AnnouncementReactionPill), findsNWidgets(2));
    expect(find.text('👍'), findsOneWidget);
    expect(find.text('4'), findsOneWidget);
    expect(find.text('👏'), findsOneWidget);
    expect(find.text('1'), findsOneWidget);
    expect(find.text('❤️'), findsNothing);
    expect(find.byTooltip('Like'), findsOneWidget);
    // Totals are for reading, not pressing.
    expect(
      tester
          .widget<AnnouncementReactionPill>(
              find.byKey(const ValueKey('reaction-total-like')))
          .onTap,
      isNull,
    );
    expect(find.byKey(const ValueKey('replies-toggle')), findsNothing);
  });

  testWidgets('counts the replies in the singular and the plural',
      (tester) async {
    await pump(tester, replyCount: 1);
    expect(find.text('1 reply'), findsOneWidget);

    await pump(tester, replyCount: 3);
    expect(find.text('3 replies'), findsOneWidget);
  });

  testWidgets('opening lists each reply with who wrote it', (tester) async {
    final api = await pump(
      tester,
      replyCount: 2,
      replies: [
        _reply('r1'),
        _reply('r2',
            name: 'Reader Two',
            role: 'teacher',
            text: 'Will the hall be open?'),
      ],
    );
    expect(api.loads, 0);

    await open(tester);

    expect(api.loads, 1);
    expect(
      find.textContaining(
        RegExp(r'^Reader One · Parent · Nov 26 2:30\sPM$'),
        findRichText: true,
      ),
      findsOneWidget,
    );
    expect(find.text('Noted, thank you.'), findsOneWidget);
    expect(
      find.textContaining('Reader Two · Teacher · ', findRichText: true),
      findsOneWidget,
    );
    expect(find.text('Will the hall be open?'), findsOneWidget);
    expect(find.byTooltip('Delete reply'), findsNWidgets(2));

    // Closing and opening again does not read them a second time.
    await open(tester);
    expect(find.text('Noted, thank you.'), findsNothing);
    await open(tester);
    expect(find.text('Noted, thank you.'), findsOneWidget);
    expect(api.loads, 1);
  });

  testWidgets(
      'a reply with no name or a role the app does not know still reads',
      (tester) async {
    await pump(
      tester,
      replyCount: 1,
      replies: [_reply('r1', name: '', role: 'circle_member')],
    );
    await open(tester);

    expect(
      find.textContaining(
        RegExp(r'^User · Nov 26 2:30\sPM$'),
        findRichText: true,
      ),
      findsOneWidget,
    );
  });

  testWidgets('says so when there are no replies', (tester) async {
    await pump(tester, replyCount: 2);
    await open(tester);

    expect(find.text('No replies.'), findsOneWidget);
    expect(find.text('0 replies'), findsOneWidget);
  });

  testWidgets('deleting a reply removes it and lowers the count',
      (tester) async {
    final api = await pump(
      tester,
      replyCount: 2,
      replies: [_reply('r1'), _reply('r2', text: 'Second reply')],
    );
    await open(tester);
    expect(find.text('2 replies'), findsOneWidget);

    await tester.tap(find.descendant(
      of: find.byKey(const ValueKey('reply-r1')),
      matching: find.byTooltip('Delete reply'),
    ));
    await tester.pumpAndSettle();

    expect(api.deleted, ['r1']);
    expect(find.text('Noted, thank you.'), findsNothing);
    expect(find.text('Second reply'), findsOneWidget);
    expect(find.text('1 reply'), findsOneWidget);
  });

  testWidgets('a reply that was not deleted stays listed with the reason',
      (tester) async {
    final api = _FakeApi([_reply('r1')])..deleteFailure = Exception('offline');
    await pump(tester, replyCount: 1, api: api);
    await open(tester);

    await tester.tap(find.byTooltip('Delete reply'));
    await tester.pumpAndSettle();

    expect(find.text('Could not delete this reply.'), findsOneWidget);
    expect(find.text('Noted, thank you.'), findsOneWidget);
    expect(find.text('1 reply'), findsOneWidget);
  });

  testWidgets('says so when the replies cannot be read', (tester) async {
    final api = _FakeApi(const [])..loadFailure = Exception('offline');
    await pump(tester, replyCount: 2, api: api);
    await open(tester);

    expect(find.text('Could not load the replies.'), findsOneWidget);
  });

  testWidgets("a refusal gives the server's reason", (tester) async {
    final api = _FakeApi([_reply('r1')])
      ..deleteFailure = FirebaseFunctionsException(
        code: 'permission-denied',
        message: 'You can only delete your own reply.',
      );
    await pump(tester, replyCount: 1, api: api);
    await open(tester);

    await tester.tap(find.byTooltip('Delete reply'));
    await tester.pumpAndSettle();

    expect(find.text('You can only delete your own reply.'), findsOneWidget);
  });

  testWidgets('it reads in French', (tester) async {
    await pump(
      tester,
      counts: {'dua': 2},
      replyCount: 1,
      replies: [_reply('r1')],
      locale: const Locale('fr'),
    );
    expect(find.text('1 réponse'), findsOneWidget);
    expect(find.byTooltip("Dou'a"), findsOneWidget);
    await open(tester);
    expect(
      find.textContaining('Reader One · Parent · ', findRichText: true),
      findsOneWidget,
    );
    expect(find.byTooltip('Supprimer la réponse'), findsOneWidget);
  });

  testWidgets('it reads in Arabic', (tester) async {
    await pump(tester, replyCount: 2, locale: const Locale('ar'));
    expect(find.text('ردّان'), findsOneWidget);
    await open(tester);
    expect(find.text('لا توجد ردود.'), findsOneWidget);
  });
}
