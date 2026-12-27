import 'package:alluwalacademyadmin/features/shift_management/screens/pause_requests_screen.dart';
import 'package:alluwalacademyadmin/features/shift_management/services/pause_request_service.dart';
import 'package:alluwalacademyadmin/features/shift_management/services/pause_requests.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_test/flutter_test.dart';

class _Decision {
  final String requestId;
  final PauseDecision decision;
  final String reason;

  const _Decision(this.requestId, this.decision, this.reason);
}

void main() {
  // Classes a week and two weeks from now, at 6 pm.
  final today = DateTime.now();
  final first = DateTime(today.year, today.month, today.day, 18)
      .add(const Duration(days: 7));

  Map<String, dynamic> classAt(String id, int daysAfterFirst) => {
        'shift_id': id,
        'title': 'Quran class',
        'start': first.add(Duration(days: daysAfterFirst)),
        'end': first.add(Duration(days: daysAfterFirst, hours: 1)),
        'student_names': ['Student One', 'Student Two'],
      };

  PauseRequest waiting({
    String id = 'req_1',
    String teacher = 'Teacher One',
    String reason = 'travel',
    String notes = 'Away that week',
  }) =>
      PauseRequests.parse(id, {
        'teacher_id': 'teacher_1',
        'teacher_name': teacher,
        'shift_ids': ['s1', 's2'],
        'classes': [classAt('s1', 0), classAt('s2', 7)],
        'reason_category': reason,
        'notes': notes,
        'status': 'pending',
      });

  PauseRequest paused({
    String id = 'req_9',
    List<String> pausedIds = const ['s1'],
    int firstClassInDays = 0,
  }) =>
      PauseRequests.parse(id, {
        'teacher_id': 'teacher_2',
        'teacher_name': 'Teacher Two',
        'shift_ids': ['s1', 's2'],
        'classes': [
          classAt('s1', firstClassInDays),
          classAt('s2', firstClassInDays + 7),
        ],
        'reason_category': 'illness',
        'status': 'approved',
        'reviewed_by_name': 'Admin One',
        'paused_shift_ids': pausedIds,
      });

  Future<List<_Decision>> pumpScreen(
    WidgetTester tester, {
    required List<PauseReviewQueue> queues,
    PauseReviewResult? answer,
    Object? failure,
    Locale locale = const Locale('en'),
    VoidCallback? onChanged,
  }) async {
    tester.view.physicalSize = const Size(900, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    final decisions = <_Decision>[];
    var loads = 0;
    await tester.pumpWidget(
      MaterialApp(
        locale: locale,
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        home: PauseRequestsScreen(
          loader: () async {
            final queue =
                queues[loads < queues.length ? loads : queues.length - 1];
            loads++;
            return queue;
          },
          reviewer: ({
            required requestId,
            required decision,
            reason = '',
          }) async {
            decisions.add(_Decision(requestId, decision, reason));
            if (failure != null) throw failure;
            return answer ?? PauseReviewResult.fromCallable(null);
          },
          onChanged: onChanged,
        ),
      ),
    );
    await tester.pumpAndSettle();
    return decisions;
  }

  const empty = PauseReviewQueue(pending: [], approved: []);

  testWidgets('says so when nothing is waiting', (tester) async {
    await pumpScreen(tester, queues: [empty]);

    expect(find.text('Pause Requests'), findsOneWidget);
    expect(find.text('No pause requests waiting.'), findsOneWidget);
    expect(find.text('Paused now'), findsNothing);
  });

  testWidgets('a waiting request shows who asked, for which days and why',
      (tester) async {
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
      ],
    );

    expect(find.text('Teacher One'), findsOneWidget);
    expect(find.text('Travel'), findsOneWidget);
    expect(find.text('Away that week'), findsOneWidget);
    expect(
      find.text('Quran class • Student One, Student Two'),
      findsNWidgets(2),
    );
    expect(
      find.textContaining(RegExp(r'• 6:00\sPM – 7:00\sPM$')),
      findsNWidgets(2),
    );
    expect(find.text('Approve & Pause'), findsOneWidget);
    expect(find.text('Decline'), findsOneWidget);
    expect(find.text('No pause requests waiting.'), findsNothing);
  });

  testWidgets('a request with no name or title still reads', (tester) async {
    final bare = PauseRequests.parse('req_bare', {
      'status': 'pending',
      'classes': [
        {'shift_id': 's1'},
      ],
    });
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [bare], approved: const []),
      ],
    );

    expect(find.text('Teacher'), findsOneWidget);
    expect(find.text('Class'), findsOneWidget);
    expect(find.text('No time given'), findsOneWidget);
    expect(find.text('Other'), findsOneWidget);
  });

  testWidgets('approving pauses the classes and says how many', (tester) async {
    var changed = 0;
    final decisions = await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
        empty,
      ],
      answer: PauseReviewResult.fromCallable({
        'pausedShiftIds': ['s1', 's2'],
        'skipped': [],
      }),
      onChanged: () => changed++,
    );

    await tester.tap(find.text('Approve & Pause'));
    await tester.pumpAndSettle();

    expect(decisions, hasLength(1));
    expect(decisions.single.requestId, 'req_1');
    expect(decisions.single.decision, PauseDecision.approve);
    expect(decisions.single.reason, '');
    expect(find.text('Paused 2 classes.'), findsOneWidget);
    expect(find.text('No pause requests waiting.'), findsOneWidget);
    expect(changed, 1);
  });

  testWidgets('an approval says which classes it left as scheduled',
      (tester) async {
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
        empty,
      ],
      answer: PauseReviewResult.fromCallable({
        'pausedShiftIds': ['s2'],
        'skipped': [
          {'shift_id': 's1', 'why': 'started'},
        ],
      }),
    );

    await tester.tap(find.text('Approve & Pause'));
    await tester.pumpAndSettle();

    expect(
      find.text('Paused 1 class. 1 class had already started or changed and '
          'stayed as scheduled.'),
      findsOneWidget,
    );
  });

  testWidgets('declining sends the reason the admin typed', (tester) async {
    final decisions = await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
        empty,
      ],
    );

    await tester.tap(find.widgetWithText(OutlinedButton, 'Decline'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), '  Exam week ');
    await tester.tap(find.widgetWithText(ElevatedButton, 'Decline'));
    await tester.pumpAndSettle();

    expect(decisions, hasLength(1));
    expect(decisions.single.decision, PauseDecision.decline);
    expect(decisions.single.reason, 'Exam week');
    expect(find.text('Pause request declined.'), findsOneWidget);
  });

  testWidgets('declining needs no reason, and cancelling sends nothing',
      (tester) async {
    final decisions = await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
      ],
    );

    await tester.tap(find.widgetWithText(OutlinedButton, 'Decline'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(decisions, isEmpty);

    await tester.tap(find.widgetWithText(OutlinedButton, 'Decline'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(ElevatedButton, 'Decline'));
    await tester.pumpAndSettle();
    expect(decisions.single.decision, PauseDecision.decline);
    expect(decisions.single.reason, '');
  });

  testWidgets('a paused request lists its paused classes and can be put back',
      (tester) async {
    final decisions = await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: const [], approved: [paused()]),
        empty,
      ],
      answer: PauseReviewResult.fromCallable({
        'resumedShiftIds': ['s1'],
      }),
    );

    expect(find.text('No pause requests waiting.'), findsOneWidget);
    expect(find.text('Paused now'), findsOneWidget);
    expect(
      find.text('Approved requests with a class still ahead. Putting a class '
          'back returns it to the schedule.'),
      findsOneWidget,
    );
    expect(find.text('Teacher Two'), findsOneWidget);
    expect(find.text('Illness / Medical'), findsOneWidget);
    expect(find.text('Approved by Admin One'), findsOneWidget);
    // Only the class the approval paused, not the one it left alone.
    expect(
      find.text('Quran class • Student One, Student Two'),
      findsOneWidget,
    );

    await tester.tap(find.text('Put back on the schedule'));
    await tester.pumpAndSettle();

    expect(decisions.single.requestId, 'req_9');
    expect(decisions.single.decision, PauseDecision.resume);
    expect(find.text('1 class back on the schedule.'), findsOneWidget);
    expect(find.text('Paused now'), findsNothing);
  });

  testWidgets('a pause whose classes have all gone by is not listed',
      (tester) async {
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(
          pending: const [],
          approved: [paused(firstClassInDays: -30)],
        ),
      ],
    );

    expect(find.text('Paused now'), findsNothing);
    expect(find.text('Put back on the schedule'), findsNothing);
  });

  testWidgets("a refusal shows the server's reason and keeps the request",
      (tester) async {
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
      ],
      failure: FirebaseFunctionsException(
        code: 'failed-precondition',
        message: 'This request was already reviewed.',
      ),
    );

    await tester.tap(find.text('Approve & Pause'));
    await tester.pumpAndSettle();

    expect(find.text('This request was already reviewed.'), findsOneWidget);
    expect(find.text('Teacher One'), findsOneWidget);
    expect(find.text('Approve & Pause'), findsOneWidget);
  });

  testWidgets('a failure with no reason says the request was not updated',
      (tester) async {
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: const []),
      ],
      failure: Exception('offline'),
    );

    await tester.tap(find.text('Approve & Pause'));
    await tester.pumpAndSettle();

    expect(find.text('Could not update this request.'), findsOneWidget);
  });

  testWidgets('a list that cannot be read says so and can be tried again',
      (tester) async {
    tester.view.physicalSize = const Size(900, 2400);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.reset);

    var loads = 0;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: const [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        home: PauseRequestsScreen(
          loader: () async {
            loads++;
            if (loads == 1) throw Exception('offline');
            return PauseReviewQueue(pending: [waiting()], approved: const []);
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Could not load pause requests.'), findsOneWidget);
    expect(find.text('No pause requests waiting.'), findsNothing);

    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();

    expect(find.text('Could not load pause requests.'), findsNothing);
    expect(find.text('Teacher One'), findsOneWidget);
  });

  testWidgets('it reads in French', (tester) async {
    await pumpScreen(
      tester,
      queues: [
        PauseReviewQueue(pending: [waiting()], approved: [paused()]),
      ],
      locale: const Locale('fr'),
    );
    expect(find.text('Demandes de pause'), findsOneWidget);
    expect(find.text('Approuver et mettre en pause'), findsOneWidget);
    expect(find.text('En pause actuellement'), findsOneWidget);
    expect(find.text("Remettre dans l'emploi du temps"), findsOneWidget);
  });

  testWidgets('it reads in Arabic', (tester) async {
    await pumpScreen(tester, queues: [empty], locale: const Locale('ar'));
    expect(find.text('طلبات الإيقاف المؤقت'), findsOneWidget);
    expect(
      find.text('لا توجد طلبات إيقاف مؤقت قيد الانتظار.'),
      findsOneWidget,
    );
  });
}
