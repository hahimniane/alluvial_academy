import 'package:alluwalacademyadmin/features/time_clock/services/clock_sections.dart';
import 'package:alluwalacademyadmin/features/time_clock/widgets/clock_sections_panel.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

// Wednesday 14 October 2026, 10:00.
final _now = DateTime(2026, 10, 14, 10);

ClockShift _shift(
  String name,
  ClockSection section, {
  DateTime? start,
  int minutes = 60,
}) {
  final begins = start ?? DateTime(2026, 10, 14, 9, 30);
  return ClockShift(
    id: name,
    name: name,
    start: begins,
    end: begins.add(Duration(minutes: minutes)),
    section: section,
  );
}

/// A class or duty that is over, so it gives a section and nothing to clock.
ClockShift _past(String name, ClockSection section) =>
    _shift(name, section, start: DateTime(2026, 10, 12, 9));

ClockEntry _entry(
  DateTime clockIn,
  String total, {
  String? category,
  String status = 'approved',
}) {
  return ClockEntry(
    clockIn: clockIn,
    clockOut: clockIn.add(const Duration(hours: 1)),
    totalHours: total,
    status: status,
    category: category,
  );
}

class _Presses {
  final clockIns = <ClockSection>[];
  final clockOuts = <String>[];
}

Widget _panel({
  List<ClockShift> shifts = const [],
  List<ClockEntry> entries = const [],
  ClockShift? running,
  ClockShift? programmed,
  bool clockLoaded = true,
  bool entriesLoaded = true,
  bool busy = false,
  _Presses? presses,
}) {
  return ClockSectionsPanel(
    shifts: shifts,
    entries: entries,
    runningShift: running,
    programmedShift: programmed,
    clockLoaded: clockLoaded,
    entriesLoaded: entriesLoaded,
    busy: busy,
    now: () => _now,
    shiftBuilder: (context, shift) => Text('card: ${shift.name}'),
    listBuilder: (context, section) => Text('list: ${section.name}'),
    onClockIn: (section) => presses?.clockIns.add(section),
    onClockOut: (shift) => presses?.clockOuts.add(shift.name),
  );
}

Future<void> _pump(
  WidgetTester tester,
  Widget panel, {
  Size size = const Size(1200, 1400),
  Locale? locale,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(MaterialApp(
    locale: locale,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    // The test font is far wider than the app's, which overflows fixed rows.
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context)
          .copyWith(textScaler: const TextScaler.linear(0.7)),
      child: child!,
    ),
    home: Scaffold(body: panel),
  ));
  await tester.pump();
}

Finder get _switch => find.byType(SegmentedButton<ClockSection>);

VoidCallback? _onPressed(WidgetTester tester, String label) => tester
    .widget<ElevatedButton>(find.widgetWithText(ElevatedButton, label))
    .onPressed;

Future<void> _show(WidgetTester tester, String section) async {
  await tester.tap(find.descendant(of: _switch, matching: find.text(section)));
  await tester.pump();
}

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  group('which sections a person has', () {
    testWidgets('classes and duties give a switch between the two',
        (tester) async {
      await _pump(
        tester,
        _panel(shifts: [
          _past('Class A', ClockSection.teaching),
          _past('Duty B', ClockSection.leadership),
        ]),
      );

      expect(_switch, findsOneWidget);
      expect(
        find.descendant(of: _switch, matching: find.text('Teaching')),
        findsOneWidget,
      );
      expect(
        find.descendant(of: _switch, matching: find.text('Leadership')),
        findsOneWidget,
      );
    });

    testWidgets('a past clock-in of the other kind is enough for the switch',
        (tester) async {
      await _pump(
        tester,
        _panel(
          shifts: [_past('Class A', ClockSection.teaching)],
          entries: [
            _entry(DateTime(2026, 3, 2, 9), '01:00', category: 'meeting'),
          ],
        ),
      );

      expect(_switch, findsOneWidget);
    });

    testWidgets('a person who only teaches sees Teaching with no switch',
        (tester) async {
      await _pump(
        tester,
        _panel(
          shifts: [_past('Class A', ClockSection.teaching)],
          entries: [_entry(DateTime(2026, 10, 13, 9), '01:00')],
        ),
      );

      expect(_switch, findsNothing);
      expect(find.text('Teaching hours'), findsOneWidget);
      expect(find.text('Teaching clock-in'), findsOneWidget);
      expect(find.text('No class to clock into right now.'), findsOneWidget);
      expect(find.text('list: teaching'), findsOneWidget);
      expect(find.text('Leadership hours'), findsNothing);
    });

    testWidgets('a person who only leads sees Leadership with no switch',
        (tester) async {
      await _pump(
        tester,
        _panel(shifts: [_past('Duty B', ClockSection.leadership)]),
      );

      expect(_switch, findsNothing);
      expect(find.text('Leadership hours'), findsOneWidget);
      expect(find.text('Leadership clock-in'), findsOneWidget);
      expect(
        find.text('No leadership duty to clock into right now.'),
        findsOneWidget,
      );
      expect(find.text('list: leadership'), findsOneWidget);
      expect(find.text('Teaching hours'), findsNothing);
    });

    testWidgets('someone with nothing at all has Teaching', (tester) async {
      await _pump(tester, _panel());

      expect(_switch, findsNothing);
      expect(find.text('Teaching hours'), findsOneWidget);
      expect(find.text('This week'), findsOneWidget);
      expect(find.text('This month'), findsOneWidget);
      expect(find.text('0h'), findsNWidgets(2));
      expect(find.text('list: teaching'), findsOneWidget);
    });
  });

  group('which section opens', () {
    final both = [
      _past('Class A', ClockSection.teaching),
      _past('Duty B', ClockSection.leadership),
    ];

    testWidgets('the one with a running session', (tester) async {
      await _pump(
        tester,
        _panel(
          shifts: [...both, _shift('Class now', ClockSection.teaching)],
          running: _shift('Duty now', ClockSection.leadership),
        ),
      );

      expect(find.text('Leadership hours'), findsOneWidget);
      expect(find.text('card: Duty now'), findsOneWidget);
      expect(find.text('list: leadership'), findsOneWidget);
    });

    testWidgets('else the one with something to clock into', (tester) async {
      await _pump(
        tester,
        _panel(shifts: [...both, _shift('Duty now', ClockSection.leadership)]),
      );

      expect(find.text('Leadership clock-in'), findsOneWidget);
      expect(find.text('card: Duty now'), findsOneWidget);
    });

    testWidgets('else Teaching', (tester) async {
      await _pump(tester, _panel(shifts: both));

      expect(find.text('Teaching hours'), findsOneWidget);
      expect(find.text('list: teaching'), findsOneWidget);
    });

    testWidgets('Teaching when both have something to clock into',
        (tester) async {
      await _pump(
        tester,
        _panel(shifts: [
          _shift('Duty now', ClockSection.leadership),
          _shift('Class now', ClockSection.teaching),
        ]),
      );

      expect(find.text('card: Class now'), findsOneWidget);
    });

    testWidgets('it waits for the first load before settling', (tester) async {
      await _pump(
        tester,
        _panel(shifts: both, clockLoaded: false, entriesLoaded: false),
      );
      expect(find.text('Teaching hours'), findsOneWidget);

      // The open session is found once everything has been read.
      await _pump(
        tester,
        _panel(
          shifts: both,
          running: _shift('Duty now', ClockSection.leadership),
        ),
      );
      expect(find.text('Leadership hours'), findsOneWidget);
    });

    testWidgets('once open, the section only changes when the person switches',
        (tester) async {
      await _pump(tester, _panel(shifts: both));
      expect(find.text('Teaching hours'), findsOneWidget);

      // A duty opens while the person is looking at Teaching.
      await _pump(
        tester,
        _panel(shifts: [...both, _shift('Duty now', ClockSection.leadership)]),
      );
      expect(find.text('Teaching hours'), findsOneWidget);
      expect(find.byTooltip('Clock in now'), findsOneWidget);

      await _show(tester, 'Leadership');
      expect(find.text('Leadership hours'), findsOneWidget);
      expect(find.text('card: Duty now'), findsOneWidget);
    });
  });

  group('the switch', () {
    testWidgets('shows each section its own hours, card and list',
        (tester) async {
      final presses = _Presses();
      await _pump(
        tester,
        _panel(
          presses: presses,
          shifts: [
            _shift('Class now', ClockSection.teaching),
            _past('Duty B', ClockSection.leadership),
          ],
          entries: [
            // Teaching: 3h 30m this week, 5h 30m this month.
            _entry(DateTime(2026, 10, 12, 9), '02:00'),
            _entry(DateTime(2026, 10, 13, 9), '01:30', category: 'teaching'),
            _entry(DateTime(2026, 10, 5, 9), '02:00'),
            // Leadership: 45m this week, 1h 45m this month.
            _entry(DateTime(2026, 10, 13, 14), '00:45', category: 'leadership'),
            _entry(DateTime(2026, 10, 6, 14), '01:00', category: 'meeting'),
            // Never counted.
            _entry(DateTime(2026, 10, 13, 16), '04:00', status: 'rejected'),
            _entry(DateTime(2026, 9, 29, 9), '08:00'),
          ],
        ),
      );

      expect(find.text('Teaching hours'), findsOneWidget);
      expect(find.text('3h 30m'), findsOneWidget);
      expect(find.text('5h 30m'), findsOneWidget);
      expect(find.text('Teaching clock-in'), findsOneWidget);
      expect(find.text('card: Class now'), findsOneWidget);
      expect(find.text('list: teaching'), findsOneWidget);

      await _show(tester, 'Leadership');

      expect(find.text('Leadership hours'), findsOneWidget);
      expect(find.text('45m'), findsOneWidget);
      expect(find.text('1h 45m'), findsOneWidget);
      expect(find.text('Leadership clock-in'), findsOneWidget);
      expect(
        find.text('No leadership duty to clock into right now.'),
        findsOneWidget,
      );
      expect(find.text('list: leadership'), findsOneWidget);
      expect(find.text('Teaching hours'), findsNothing);
      expect(find.text('3h 30m'), findsNothing);
      expect(find.text('list: teaching'), findsNothing);

      await _show(tester, 'Teaching');

      expect(find.text('3h 30m'), findsOneWidget);
      expect(find.text('list: teaching'), findsOneWidget);
    });

    testWidgets('marks the section with a running session', (tester) async {
      await _pump(
        tester,
        _panel(
          shifts: [_shift('Duty now', ClockSection.leadership)],
          running: _shift('Class now', ClockSection.teaching),
        ),
      );

      expect(find.byTooltip('In progress'), findsOneWidget);
      // The duty still waits for its clock-in, after this clock-out.
      expect(find.byTooltip('Clock in now'), findsOneWidget);
    });

    testWidgets('a running session alone marks only its own section',
        (tester) async {
      await _pump(
        tester,
        _panel(
          shifts: [_past('Duty B', ClockSection.leadership)],
          running: _shift('Class now', ClockSection.teaching),
        ),
      );

      expect(find.byTooltip('In progress'), findsOneWidget);
      expect(find.byTooltip('Clock in now'), findsNothing);
    });

    testWidgets('marks each section that can be clocked into', (tester) async {
      await _pump(
        tester,
        _panel(shifts: [
          _shift('Class now', ClockSection.teaching),
          _shift('Duty now', ClockSection.leadership),
        ]),
      );

      expect(find.byTooltip('Clock in now'), findsNWidgets(2));
      expect(find.byTooltip('In progress'), findsNothing);
    });

    testWidgets('marks nothing when there is nothing to do', (tester) async {
      await _pump(
        tester,
        _panel(shifts: [
          _past('Class A', ClockSection.teaching),
          _past('Duty B', ClockSection.leadership),
        ]),
      );

      expect(find.byTooltip('Clock in now'), findsNothing);
      expect(find.byTooltip('In progress'), findsNothing);
    });
  });

  group('the clock-in card', () {
    testWidgets('clocks into the section shown', (tester) async {
      final presses = _Presses();
      await _pump(
        tester,
        _panel(
          presses: presses,
          shifts: [
            _shift('Class now', ClockSection.teaching),
            _shift('Duty now', ClockSection.leadership),
          ],
        ),
      );

      await tester.tap(find.widgetWithText(ElevatedButton, 'Clock In Now'));
      await _show(tester, 'Leadership');
      await tester.tap(find.widgetWithText(ElevatedButton, 'Clock In Now'));

      expect(
          presses.clockIns, [ClockSection.teaching, ClockSection.leadership]);
      expect(presses.clockOuts, isEmpty);
    });

    testWidgets('offers the earliest class whose window is open',
        (tester) async {
      await _pump(
        tester,
        _panel(shifts: [
          _shift('Second class', ClockSection.teaching,
              start: DateTime(2026, 10, 14, 9, 45)),
          _shift('First class', ClockSection.teaching,
              start: DateTime(2026, 10, 14, 9, 15)),
        ]),
      );

      expect(find.text('card: First class'), findsOneWidget);
      expect(find.text('card: Second class'), findsNothing);
    });

    testWidgets('programs a class that has not started yet', (tester) async {
      final presses = _Presses();
      await _pump(
        tester,
        _panel(
          presses: presses,
          shifts: [
            _shift('Class soon', ClockSection.teaching,
                start: DateTime(2026, 10, 14, 10, 0, 40)),
          ],
        ),
      );

      expect(find.widgetWithText(ElevatedButton, 'Clock In Now'), findsNothing);
      await tester.tap(find.widgetWithText(ElevatedButton, 'Program Clock-In'));

      expect(presses.clockIns, [ClockSection.teaching]);
    });

    testWidgets('a programmed start waits with no clock button',
        (tester) async {
      final soon = _shift('Class soon', ClockSection.teaching,
          start: DateTime(2026, 10, 14, 10, 0, 40));
      await _pump(tester, _panel(shifts: [soon], programmed: soon));

      expect(find.text('card: Class soon'), findsOneWidget);
      expect(find.byType(ElevatedButton), findsNothing);
    });

    testWidgets('clocks out of the running session', (tester) async {
      final presses = _Presses();
      final running = _shift('Class now', ClockSection.teaching);
      await _pump(
        tester,
        _panel(presses: presses, shifts: [running], running: running),
      );

      expect(find.widgetWithText(ElevatedButton, 'Clock In Now'), findsNothing);
      await tester.tap(find.widgetWithText(ElevatedButton, 'Clock Out'));

      expect(presses.clockOuts, ['Class now']);
      expect(presses.clockIns, isEmpty);
    });

    testWidgets('waits while a clock-in is being checked', (tester) async {
      await _pump(
        tester,
        _panel(
          busy: true,
          shifts: [_shift('Class now', ClockSection.teaching)],
        ),
      );

      expect(_onPressed(tester, 'Processing'), isNull);
    });
  });

  group('one running session at a time', () {
    testWidgets('the other section cannot be clocked into', (tester) async {
      final presses = _Presses();
      final running = _shift('Class now', ClockSection.teaching);
      await _pump(
        tester,
        _panel(
          presses: presses,
          shifts: [running, _shift('Duty now', ClockSection.leadership)],
          running: running,
        ),
      );

      // Opens on the running session, which can be clocked out of.
      expect(find.text('Teaching clock-in'), findsOneWidget);
      expect(_onPressed(tester, 'Clock Out'), isNotNull);
      expect(find.textContaining('first.'), findsNothing);

      await _show(tester, 'Leadership');

      expect(find.text('card: Duty now'), findsOneWidget);
      expect(_onPressed(tester, 'Clock In Now'), isNull);
      expect(find.text('Clock out of "Class now" first.'), findsOneWidget);

      await tester.tap(
        find.widgetWithText(ElevatedButton, 'Clock In Now'),
        warnIfMissed: false,
      );
      expect(presses.clockIns, isEmpty);
      expect(presses.clockOuts, isEmpty);
    });

    testWidgets('a running leadership duty blocks teaching the same way',
        (tester) async {
      final running = _shift('Duty now', ClockSection.leadership);
      await _pump(
        tester,
        _panel(
          shifts: [
            running,
            _shift('Class soon', ClockSection.teaching,
                start: DateTime(2026, 10, 14, 10, 0, 40)),
          ],
          running: running,
        ),
      );

      await _show(tester, 'Teaching');

      expect(_onPressed(tester, 'Program Clock-In'), isNull);
      expect(find.text('Clock out of "Duty now" first.'), findsOneWidget);
    });

    testWidgets('clocking out frees the other section', (tester) async {
      final shifts = [
        _shift('Class now', ClockSection.teaching),
        _shift('Duty now', ClockSection.leadership),
      ];
      await _pump(tester, _panel(shifts: shifts, running: shifts.first));
      await _show(tester, 'Leadership');
      expect(_onPressed(tester, 'Clock In Now'), isNull);

      await _pump(tester, _panel(shifts: shifts));

      expect(find.text('Leadership clock-in'), findsOneWidget);
      expect(_onPressed(tester, 'Clock In Now'), isNotNull);
      expect(find.textContaining('first.'), findsNothing);
    });
  });

  group('small screens and languages', () {
    testWidgets('fits a phone without overflowing', (tester) async {
      final running = _shift('Class now', ClockSection.teaching);
      await _pump(
        tester,
        _panel(
          shifts: [running, _shift('Duty now', ClockSection.leadership)],
          running: running,
          entries: [_entry(DateTime(2026, 10, 13, 9), '01:30')],
        ),
        size: const Size(360, 640),
      );

      expect(tester.takeException(), isNull);
      expect(find.text('Teaching hours'), findsOneWidget);
      expect(find.text('1h 30m'), findsNWidgets(2));
      expect(find.text('list: teaching'), findsOneWidget);
    });

    testWidgets('speaks French', (tester) async {
      final running = _shift('Cours du matin', ClockSection.teaching);
      await _pump(
        tester,
        _panel(
          shifts: [running, _shift('Réunion', ClockSection.leadership)],
          running: running,
        ),
        locale: const Locale('fr'),
      );

      expect(find.text('Heures d\'enseignement'), findsOneWidget);
      expect(find.text('Cette semaine'), findsOneWidget);
      expect(find.text('Ce mois-ci'), findsOneWidget);
      expect(find.text('Pointage enseignement'), findsOneWidget);
      expect(find.byTooltip('En cours'), findsOneWidget);

      await _show(tester, 'Direction');

      expect(find.text('Heures de direction'), findsOneWidget);
      expect(find.text('Pointage direction'), findsOneWidget);
      expect(
        find.text('Pointez d\'abord la sortie de « Cours du matin ».'),
        findsOneWidget,
      );
    });
  });
}
