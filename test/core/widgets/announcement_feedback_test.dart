import 'dart:async';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

import 'package:alluwalacademyadmin/core/models/announcement.dart';
import 'package:alluwalacademyadmin/core/services/announcement_service.dart';
import 'package:alluwalacademyadmin/core/widgets/announcement_feedback.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

/// Stands in for the server: records what was asked and answers or refuses.
class _FakeApi extends AnnouncementFeedbackApi {
  final reactions = <String?>[];
  final sent = <String>[];
  final deleted = <String>[];
  Object? failure;
  Completer<void>? hold;

  Future<void> _answer() async {
    final waiting = hold;
    if (waiting != null) await waiting.future;
    final error = failure;
    if (error != null) throw error;
  }

  @override
  Future<void> react(String announcementId, String? reaction) async {
    reactions.add(reaction);
    await _answer();
  }

  @override
  Future<MyAnnouncementReply> reply(String announcementId, String text) async {
    sent.add(text);
    await _answer();
    return MyAnnouncementReply(
      id: 'new${sent.length}',
      text: text,
      createdAt: DateTime(2026, 11, 26, 14, 30),
    );
  }

  @override
  Future<void> deleteReply(String announcementId, String replyId) async {
    deleted.add(replyId);
    await _answer();
  }
}

Announcement _item({Map<String, int> counts = const {}}) => Announcement(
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
    );

MyAnnouncementReply _reply(String id, String text) => MyAnnouncementReply(
      id: id,
      text: text,
      createdAt: DateTime(2026, 11, 25, 9, 5),
    );

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  Future<_FakeApi> pump(
    WidgetTester tester, {
    Map<String, int> counts = const {},
    MyAnnouncementFeedback mine = MyAnnouncementFeedback.none,
    Locale locale = const Locale('en'),
    _FakeApi? api,
  }) async {
    final fake = api ?? _FakeApi();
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
            child: AnnouncementFeedback(
              item: _item(counts: counts),
              mine: mine,
              api: fake,
            ),
          ),
        ),
      ),
    );
    return fake;
  }

  AnnouncementReactionPill pill(WidgetTester tester, String key) => tester
      .widget<AnnouncementReactionPill>(find.byKey(ValueKey('reaction-$key')));

  Finder pillTap(String key) => find.byKey(ValueKey('reaction-$key'));

  bool canSend(WidgetTester tester) =>
      tester
          .widget<FilledButton>(find.byKey(const ValueKey('reply-send')))
          .onPressed !=
      null;

  group('the reaction row', () {
    testWidgets(
        'shows the five reactions, with a total only where there is one',
        (tester) async {
      await pump(tester, counts: {'like': 3, 'dua': 1});

      for (final emoji in ['👍', '❤️', '🤲', '🎉', '👏']) {
        expect(find.text(emoji), findsOneWidget);
      }
      expect(pill(tester, 'like').count, 3);
      expect(find.text('3'), findsOneWidget);
      expect(find.text('1'), findsOneWidget);
      expect(find.text('0'), findsNothing);
      for (final reaction in announcementReactions) {
        expect(pill(tester, reaction.key).chosen, isFalse);
      }
      for (final label in ['Like', 'Love', 'Dua', 'Celebrate', 'Applause']) {
        expect(find.byTooltip(label), findsOneWidget);
      }
    });

    testWidgets('choosing one marks it and adds to its total', (tester) async {
      final api = await pump(tester, counts: {'like': 2});

      await tester.tap(pillTap('like'));
      await tester.pumpAndSettle();

      expect(api.reactions, ['like']);
      expect(pill(tester, 'like').chosen, isTrue);
      expect(pill(tester, 'like').count, 3);
    });

    testWidgets('choosing another moves the reaction', (tester) async {
      final api = await pump(
        tester,
        counts: {'like': 3},
        mine: const MyAnnouncementFeedback(reaction: 'like'),
      );
      expect(pill(tester, 'like').chosen, isTrue);

      await tester.tap(pillTap('dua'));
      await tester.pumpAndSettle();

      expect(api.reactions, ['dua']);
      expect(pill(tester, 'like').chosen, isFalse);
      expect(pill(tester, 'like').count, 2);
      expect(pill(tester, 'dua').chosen, isTrue);
      expect(pill(tester, 'dua').count, 1);
    });

    testWidgets('pressing the chosen one again takes it back', (tester) async {
      final api = await pump(
        tester,
        counts: {'celebrate': 1},
        mine: const MyAnnouncementFeedback(reaction: 'celebrate'),
      );

      await tester.tap(pillTap('celebrate'));
      await tester.pumpAndSettle();

      expect(api.reactions, [null]);
      expect(pill(tester, 'celebrate').chosen, isFalse);
      expect(pill(tester, 'celebrate').count, 0);
      expect(find.text('1'), findsNothing);
    });

    testWidgets('a reaction that was not saved goes back to what it was',
        (tester) async {
      final api = _FakeApi()..hold = Completer<void>();
      await pump(
        tester,
        counts: {'like': 2, 'love': 5},
        mine: const MyAnnouncementFeedback(reaction: 'like'),
        api: api,
      );

      await tester.tap(pillTap('love'));
      await tester.pump();
      // Shown at once, before the server answers.
      expect(pill(tester, 'love').chosen, isTrue);
      expect(pill(tester, 'love').count, 6);
      expect(pill(tester, 'like').count, 1);

      api.failure = Exception('offline');
      api.hold!.complete();
      await tester.pumpAndSettle();

      expect(pill(tester, 'love').chosen, isFalse);
      expect(pill(tester, 'love').count, 5);
      expect(pill(tester, 'like').chosen, isTrue);
      expect(pill(tester, 'like').count, 2);
    });

    testWidgets('a second press waits for the first to be saved',
        (tester) async {
      final api = _FakeApi()..hold = Completer<void>();
      await pump(tester, api: api);

      await tester.tap(pillTap('like'));
      await tester.pump();
      await tester.tap(pillTap('clap'));
      await tester.pump();
      expect(api.reactions, ['like']);
      expect(pill(tester, 'clap').chosen, isFalse);

      api.hold!.complete();
      await tester.pumpAndSettle();
      await tester.tap(pillTap('clap'));
      await tester.pumpAndSettle();
      expect(api.reactions, ['like', 'clap']);
      expect(pill(tester, 'clap').chosen, isTrue);
      expect(pill(tester, 'like').count, 0);
    });
  });

  group('the reply box', () {
    Future<void> open(WidgetTester tester) async {
      await tester.tap(find.byKey(const ValueKey('reply-toggle')));
      await tester.pumpAndSettle();
    }

    testWidgets('opens from Reply and says who reads it', (tester) async {
      await pump(tester);
      expect(find.text('Reply'), findsOneWidget);
      expect(find.byType(TextField), findsNothing);

      await open(tester);

      expect(find.text('Write a reply'), findsOneWidget);
      expect(find.text("Only the school's admins see your reply."),
          findsOneWidget);
      expect(find.text('Send'), findsOneWidget);

      await open(tester);
      expect(find.byType(TextField), findsNothing);
    });

    testWidgets('Send waits for something to send', (tester) async {
      await pump(tester);
      await open(tester);
      expect(canSend(tester), isFalse);

      await tester.enterText(find.byType(TextField), '   ');
      await tester.pump();
      expect(canSend(tester), isFalse);

      await tester.enterText(find.byType(TextField), 'Thank you');
      await tester.pump();
      expect(canSend(tester), isTrue);
    });

    testWidgets('a sent reply appears and the box empties', (tester) async {
      final api = await pump(tester);
      await open(tester);

      await tester.enterText(find.byType(TextField), '  Thank you  ');
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('reply-send')));
      await tester.pumpAndSettle();

      expect(api.sent, ['Thank you']);
      expect(find.byKey(const ValueKey('reply-new1')), findsOneWidget);
      expect(find.text('Thank you'), findsOneWidget);
      expect(find.textContaining('Nov 26'), findsOneWidget);
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text,
          isEmpty);
      expect(canSend(tester), isFalse);
      expect(find.text('Your replies (1)'), findsOneWidget);
      expect(find.text('Reply'), findsNothing);
    });

    testWidgets('says Sending while the reply is on its way', (tester) async {
      final api = _FakeApi()..hold = Completer<void>();
      await pump(tester, api: api);
      await open(tester);
      await tester.enterText(find.byType(TextField), 'Thank you');
      await tester.pump();

      await tester.tap(find.byKey(const ValueKey('reply-send')));
      await tester.pump();
      expect(find.text('Sending...'), findsOneWidget);
      expect(canSend(tester), isFalse);

      api.hold!.complete();
      await tester.pumpAndSettle();
      expect(find.text('Send'), findsOneWidget);
    });

    testWidgets("lists the reader's own replies, and deleting removes one",
        (tester) async {
      final api = await pump(
        tester,
        mine: MyAnnouncementFeedback(replies: [
          _reply('r1', 'First thought'),
          _reply('r2', 'Second thought'),
        ]),
      );
      expect(find.text('Your replies (2)'), findsOneWidget);
      await open(tester);
      expect(find.text('First thought'), findsOneWidget);
      expect(find.text('Second thought'), findsOneWidget);
      expect(find.textContaining('Nov 25'), findsNWidgets(2));

      await tester.tap(find.descendant(
        of: find.byKey(const ValueKey('reply-r1')),
        matching: find.byTooltip('Delete reply'),
      ));
      await tester.pumpAndSettle();

      expect(api.deleted, ['r1']);
      expect(find.text('First thought'), findsNothing);
      expect(find.text('Second thought'), findsOneWidget);
      expect(find.text('Your replies (1)'), findsOneWidget);
    });

    testWidgets('a reply that was not sent stays in the box with the reason',
        (tester) async {
      final api = _FakeApi()..failure = Exception('offline');
      await pump(tester, api: api);
      await open(tester);
      await tester.enterText(find.byType(TextField), 'Thank you');
      await tester.pump();

      await tester.tap(find.byKey(const ValueKey('reply-send')));
      await tester.pumpAndSettle();

      expect(
          find.text('Could not send your reply. Try again.'), findsOneWidget);
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text,
          'Thank you');
      expect(find.text('Reply'), findsOneWidget);
      expect(canSend(tester), isTrue);

      // The reason clears on the next try.
      api.failure = null;
      await tester.tap(find.byKey(const ValueKey('reply-send')));
      await tester.pumpAndSettle();
      expect(find.text('Could not send your reply. Try again.'), findsNothing);
      expect(find.text('Your replies (1)'), findsOneWidget);
    });

    testWidgets('a reply that was not deleted stays listed with the reason',
        (tester) async {
      final api = _FakeApi()..failure = Exception('offline');
      await pump(
        tester,
        mine: MyAnnouncementFeedback(replies: [_reply('r1', 'First thought')]),
        api: api,
      );
      await open(tester);

      await tester.tap(find.byTooltip('Delete reply'));
      await tester.pumpAndSettle();

      expect(
          find.text('Could not delete this reply. Try again.'), findsOneWidget);
      expect(find.text('First thought'), findsOneWidget);
    });

    testWidgets('stops at ten replies without asking the server',
        (tester) async {
      final api = await pump(
        tester,
        mine: MyAnnouncementFeedback(replies: [
          for (var index = 0; index < 10; index++)
            _reply('r$index', 'Thought $index'),
        ]),
      );
      await open(tester);
      await tester.enterText(find.byType(TextField), 'One more');
      await tester.pump();

      await tester.tap(find.byKey(const ValueKey('reply-send')));
      await tester.pumpAndSettle();

      expect(find.text('You can send up to 10 replies to one announcement.'),
          findsOneWidget);
      expect(api.sent, isEmpty);
    });

    testWidgets('the box takes no more than a reply may hold', (tester) async {
      await pump(tester);
      await open(tester);
      expect(tester.widget<TextField>(find.byType(TextField)).maxLength, 1000);
    });
  });

  group('what the server refused', () {
    FirebaseFunctionsException refusal(String message) =>
        FirebaseFunctionsException(
            code: 'failed-precondition', message: message);

    testWidgets('is said in the reader\'s language where the app has it',
        (tester) async {
      final api = _FakeApi()
        ..failure = refusal('This announcement is no longer available.');
      await pump(tester, api: api, locale: const Locale('fr'));
      await tester.tap(find.byKey(const ValueKey('reply-toggle')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Merci');
      await tester.pump();

      await tester.tap(find.byKey(const ValueKey('reply-send')));
      await tester.pumpAndSettle();

      expect(find.text("Cette annonce n'est plus disponible."), findsOneWidget);
    });

    testWidgets('reads the same sentences the website shows', (tester) async {
      late AppLocalizations l10n;
      await tester.pumpWidget(MaterialApp(
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Builder(builder: (context) {
          l10n = AppLocalizations.of(context)!;
          return const SizedBox.shrink();
        }),
      ));
      String said(Object error) =>
          announcementFeedbackError(l10n, error, 'fallback');

      for (final sentence in [
        'This announcement is no longer available.',
        'This announcement is not addressed to you.',
        'Write a reply first.',
        'A reply can be up to 1000 characters.',
        'You can send up to 10 replies to one announcement.',
        'You can only delete your own reply.',
      ]) {
        expect(said(refusal(sentence)), sentence);
      }
      expect(said(Exception('offline')), 'fallback');
      expect(
        said(FirebaseFunctionsException(code: 'internal', message: 'INTERNAL')),
        'fallback',
      );
    });
  });

  testWidgets('fits a narrow phone, in French with every total showing',
      (tester) async {
    final api = _FakeApi();
    tester.view.physicalSize = const Size(320, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('fr'),
        localizationsDelegates: AppLocalizations.localizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: SingleChildScrollView(
            padding: const EdgeInsets.all(28),
            child: AnnouncementFeedback(
              item: _item(counts: {
                for (final reaction in announcementReactions) reaction.key: 128,
              }),
              mine: MyAnnouncementFeedback(
                reaction: 'dua',
                replies: [
                  _reply('r1', 'Merci beaucoup pour cette annonce. ' * 4)
                ],
              ),
              api: api,
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.byKey(const ValueKey('reply-toggle')));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('Vos réponses (1)'), findsOneWidget);
    expect(find.text('Envoyer'), findsOneWidget);
  });

  group('in other languages', () {
    testWidgets('French', (tester) async {
      await pump(
        tester,
        locale: const Locale('fr'),
        mine: MyAnnouncementFeedback(replies: [_reply('r1', 'Merci')]),
      );
      expect(find.text('Vos réponses (1)'), findsOneWidget);
      for (final label in [
        "J'aime",
        "J'adore",
        "Dou'a",
        'Bravo',
        'Applaudissements'
      ]) {
        expect(find.byTooltip(label), findsOneWidget);
      }
      await tester.tap(find.byKey(const ValueKey('reply-toggle')));
      await tester.pumpAndSettle();
      expect(find.text('Écrire une réponse'), findsOneWidget);
      expect(
        find.text("Seuls les administrateurs de l'école voient votre réponse."),
        findsOneWidget,
      );
      expect(find.text('Envoyer'), findsOneWidget);
      expect(find.byTooltip('Supprimer la réponse'), findsOneWidget);
    });

    testWidgets('Arabic', (tester) async {
      await pump(tester, locale: const Locale('ar'));
      expect(find.text('رد'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('reply-toggle')));
      await tester.pumpAndSettle();
      expect(find.text('اكتب رداً'), findsOneWidget);
      expect(find.text('إرسال'), findsOneWidget);
    });
  });
}
