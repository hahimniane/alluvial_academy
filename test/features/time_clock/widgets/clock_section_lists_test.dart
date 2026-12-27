import 'package:alluwalacademyadmin/features/time_clock/enums/timesheet_enums.dart';
import 'package:alluwalacademyadmin/features/time_clock/models/timesheet_entry.dart';
import 'package:alluwalacademyadmin/features/time_clock/services/clock_sections.dart';
import 'package:alluwalacademyadmin/features/time_clock/widgets/mobile_timesheet_view.dart';
import 'package:alluwalacademyadmin/features/time_clock/widgets/timesheet_table.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

String _day(DateTime date) => DateFormat('MMM dd, yyyy').format(date);

TimesheetEntry _row(
  String id,
  String subject,
  String date, {
  String? category,
  TimesheetStatus status = TimesheetStatus.approved,
}) {
  return TimesheetEntry(
    documentId: id,
    date: date,
    subject: subject,
    start: '9:00 AM',
    end: '10:00 AM',
    totalHours: '01:00',
    description: '',
    status: status,
    rawDocumentData: {
      'date': date,
      'start_time': '9:00 AM',
      'end_time': '10:00 AM',
      'total_hours': '01:00',
      if (category != null) 'shift_category': category,
    },
  );
}

class _Loader {
  _Loader(this.rows);

  final List<TimesheetEntry> rows;
  int reads = 0;

  Future<List<TimesheetEntry>> call() async {
    reads++;
    return List.of(rows);
  }
}

Future<void> _pump(
  WidgetTester tester,
  Widget list, {
  Size size = const Size(420, 2400),
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    // The test font is far wider than the app's, which overflows fixed rows.
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context)
          .copyWith(textScaler: const TextScaler.linear(0.7)),
      child: child!,
    ),
    home: Scaffold(body: list),
  ));
  await tester.pump();
  await tester.pump();
}

double _top(WidgetTester tester, String text) =>
    tester.getTopLeft(find.text(text)).dy;

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  final today = DateTime.now();

  // As text, the September date sorts above the October one, and last
  // year's November above both.
  List<TimesheetEntry> rows() => [
        _row('t1', 'Student Amber', 'Sep 30, 2026'),
        _row('l1', 'Staff meeting', 'Oct 01, 2026', category: 'meeting'),
        _row('t2', 'Student Birch', 'Oct 02, 2026', category: 'teaching'),
        _row('l2', 'Operations duty', 'Sep 29, 2026', category: 'leadership'),
        _row('t3', 'Student Cedar', 'Nov 01, 2025'),
      ];

  group('phone timesheet list', () {
    testWidgets('lists only the clock-ins of its section', (tester) async {
      final loader = _Loader(rows());
      List<TimesheetEntry>? reported;

      await _pump(
        tester,
        MobileTimesheetView(
          section: ClockSection.teaching,
          loadEntries: loader.call,
          onEntriesLoaded: (all) => reported = all,
        ),
      );

      expect(find.text('Student Amber'), findsOneWidget);
      expect(find.text('Student Birch'), findsOneWidget);
      expect(find.text('Student Cedar'), findsOneWidget);
      expect(find.text('Staff meeting'), findsNothing);
      expect(find.text('Operations duty'), findsNothing);
      // The hours summaries still get every clock-in, both sections.
      expect(reported, hasLength(5));
    });

    testWidgets('changes with the section without reading again',
        (tester) async {
      final loader = _Loader(rows());
      Widget list(ClockSection section) => MobileTimesheetView(
            section: section,
            loadEntries: loader.call,
          );

      await _pump(tester, list(ClockSection.teaching));
      await _pump(tester, list(ClockSection.leadership));

      expect(find.text('Staff meeting'), findsOneWidget);
      expect(find.text('Operations duty'), findsOneWidget);
      expect(find.text('Student Amber'), findsNothing);
      expect(find.text('Student Birch'), findsNothing);
      expect(loader.reads, 1);
    });

    testWidgets('orders by real date, newest first', (tester) async {
      final loader = _Loader(rows());

      await _pump(
        tester,
        MobileTimesheetView(
          section: ClockSection.teaching,
          loadEntries: loader.call,
        ),
      );

      expect(
        _top(tester, 'Student Birch'),
        lessThan(_top(tester, 'Student Amber')),
      );
      expect(
        _top(tester, 'Student Amber'),
        lessThan(_top(tester, 'Student Cedar')),
      );
    });

    testWidgets('its filters act on the section shown', (tester) async {
      final loader = _Loader([
        ...rows(),
        _row('t4', 'Student Dune', _day(today)),
        _row('l3', 'Board call', _day(today), category: 'leadership'),
      ]);

      await _pump(
        tester,
        MobileTimesheetView(
          section: ClockSection.leadership,
          loadEntries: loader.call,
        ),
      );
      await tester.tap(find.text('Today'));
      await tester.pump();
      await tester.pump();

      expect(find.text('Board call'), findsOneWidget);
      expect(find.text('Student Dune'), findsNothing);
      expect(find.text('Staff meeting'), findsNothing);
    });

    testWidgets('reloads when told to', (tester) async {
      final loader = _Loader(rows());
      final reload = ValueNotifier<int>(0);
      addTearDown(reload.dispose);

      await _pump(
        tester,
        MobileTimesheetView(
          section: ClockSection.leadership,
          loadEntries: loader.call,
          refresh: reload,
        ),
      );
      expect(find.text('Budget review'), findsNothing);

      loader.rows.add(
        _row('l4', 'Budget review', 'Oct 03, 2026', category: 'leadership'),
      );
      reload.value++;
      await tester.pump();
      await tester.pump();

      expect(loader.reads, 2);
      expect(find.text('Budget review'), findsOneWidget);
    });

    testWidgets('with no section it lists everything', (tester) async {
      final loader = _Loader(rows());

      await _pump(tester, MobileTimesheetView(loadEntries: loader.call));

      expect(find.text('Student Amber'), findsOneWidget);
      expect(find.text('Staff meeting'), findsOneWidget);
      expect(find.text('Operations duty'), findsOneWidget);
    });
  });

  group('desktop timesheet table', () {
    const desktop = Size(1600, 1200);

    testWidgets('lists only the clock-ins of its section, newest first',
        (tester) async {
      final loader = _Loader(rows());
      List<TimesheetEntry>? reported;

      await _pump(
        tester,
        TimesheetTable(
          section: ClockSection.teaching,
          loadEntries: loader.call,
          onEntriesLoaded: (all) => reported = all,
        ),
        size: desktop,
      );

      expect(find.text('Student Amber'), findsOneWidget);
      expect(find.text('Student Birch'), findsOneWidget);
      expect(find.text('Student Cedar'), findsOneWidget);
      expect(find.text('Staff meeting'), findsNothing);
      expect(find.text('Operations duty'), findsNothing);
      expect(
        _top(tester, 'Student Birch'),
        lessThan(_top(tester, 'Student Amber')),
      );
      expect(
        _top(tester, 'Student Amber'),
        lessThan(_top(tester, 'Student Cedar')),
      );
      expect(reported, hasLength(5));
    });

    testWidgets('changes with the section without reading again',
        (tester) async {
      final loader = _Loader(rows());
      Widget table(ClockSection section) => TimesheetTable(
            section: section,
            loadEntries: loader.call,
          );

      await _pump(tester, table(ClockSection.teaching), size: desktop);
      await _pump(tester, table(ClockSection.leadership), size: desktop);

      expect(find.text('Staff meeting'), findsOneWidget);
      expect(find.text('Operations duty'), findsOneWidget);
      expect(find.text('Student Amber'), findsNothing);
      expect(
        _top(tester, 'Staff meeting'),
        lessThan(_top(tester, 'Operations duty')),
      );
      expect(loader.reads, 1);
    });

    testWidgets('"submit drafts" counts the drafts of the section shown',
        (tester) async {
      final loader = _Loader([
        ...rows(),
        _row('t5', 'Student Elm', 'Oct 05, 2026',
            status: TimesheetStatus.draft),
        _row('t6', 'Student Fern', 'Oct 06, 2026',
            status: TimesheetStatus.draft),
        _row('l5', 'Parent call', 'Oct 05, 2026',
            category: 'leadership', status: TimesheetStatus.draft),
      ]);
      Widget table(ClockSection section) => TimesheetTable(
            section: section,
            loadEntries: loader.call,
          );

      await _pump(tester, table(ClockSection.teaching), size: desktop);
      expect(find.text('Submit Drafts (2)'), findsOneWidget);

      await _pump(tester, table(ClockSection.leadership), size: desktop);
      expect(find.text('Submit Drafts (1)'), findsOneWidget);
    });

    testWidgets('its filter acts on the section shown', (tester) async {
      final loader = _Loader([
        ...rows(),
        _row('t4', 'Student Dune', _day(today)),
        _row('l3', 'Board call', _day(today), category: 'leadership'),
      ]);

      await _pump(
        tester,
        TimesheetTable(
          section: ClockSection.teaching,
          loadEntries: loader.call,
        ),
        size: desktop,
      );
      await tester.tap(find.text('All Time'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Today').last);
      await tester.pumpAndSettle();

      expect(find.text('Student Dune'), findsOneWidget);
      expect(find.text('Board call'), findsNothing);
      expect(find.text('Student Amber'), findsNothing);
    });
  });
}
