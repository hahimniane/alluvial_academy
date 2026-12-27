import 'package:alluwalacademyadmin/features/dashboard/widgets/leadership_hours_card.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';

Widget _app(Widget child, {Locale locale = const Locale('en')}) => MaterialApp(
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: Center(child: child)),
    );

/// A phone in portrait, where the block sits on the teacher home.
Future<void> _pumpOnPhone(
  WidgetTester tester,
  Widget child, {
  Locale locale = const Locale('en'),
}) async {
  tester.view.physicalSize = const Size(360, 640);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(_app(
    Padding(padding: const EdgeInsets.all(20), child: child),
    locale: locale,
  ));
}

void main() {
  setUpAll(() => GoogleFonts.config.allowRuntimeFetching = false);

  group('LeadershipHoursCard', () {
    testWidgets('shows the hours and the earnings of the week and the month',
        (tester) async {
      await _pumpOnPhone(
        tester,
        const LeadershipHoursCard(
          weekHours: '45m',
          monthHours: '3h 30m',
          weekEarnings: 7.5,
          monthEarnings: 35,
        ),
      );

      expect(find.text('Leadership hours'), findsOneWidget);
      expect(find.text('This week'), findsOneWidget);
      expect(find.text('This month'), findsOneWidget);
      expect(find.text('45m'), findsOneWidget);
      expect(find.text('3h 30m'), findsOneWidget);
      expect(find.text(r'$7.50'), findsOneWidget);
      expect(find.text(r'$35.00'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('nothing clocked reads as zero, with no pending mark',
        (tester) async {
      await _pumpOnPhone(
        tester,
        const LeadershipHoursCard(
          weekHours: '0h',
          monthHours: '0h',
          weekEarnings: 0,
          monthEarnings: 0,
        ),
      );

      expect(find.text('0h'), findsNWidgets(2));
      expect(find.text(r'$0.00'), findsNWidgets(2));
      expect(find.byIcon(Icons.pending), findsNothing);
    });

    testWidgets('marks leadership pay that waits for approval', (tester) async {
      await _pumpOnPhone(
        tester,
        const LeadershipHoursCard(
          weekHours: '1h',
          monthHours: '4h',
          weekEarnings: 10,
          monthEarnings: 40,
          payPending: true,
        ),
      );

      expect(find.byIcon(Icons.pending), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('reads in French', (tester) async {
      await _pumpOnPhone(
        tester,
        const LeadershipHoursCard(
          weekHours: '45m',
          monthHours: '3h 30m',
          weekEarnings: 7.5,
          monthEarnings: 35,
        ),
        locale: const Locale('fr'),
      );

      expect(find.text('Heures de direction'), findsOneWidget);
      expect(find.text('Cette semaine'), findsOneWidget);
      expect(find.text('Ce mois-ci'), findsOneWidget);
    });
  });

  group('ClockSectionChip', () {
    testWidgets('names a class Teaching and a duty Leadership', (tester) async {
      await tester.pumpWidget(_app(const Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          ClockSectionChip(leadership: false),
          ClockSectionChip(leadership: true, onColor: true),
        ],
      )));

      expect(find.text('Teaching'), findsOneWidget);
      expect(find.text('Leadership'), findsOneWidget);
    });

    testWidgets('reads in French and in Arabic', (tester) async {
      await tester.pumpWidget(_app(
        const ClockSectionChip(leadership: true),
        locale: const Locale('fr'),
      ));
      expect(find.text('Direction'), findsOneWidget);

      await tester.pumpWidget(_app(
        const ClockSectionChip(leadership: false),
        locale: const Locale('ar'),
      ));
      await tester.pump();
      expect(find.text('التدريس'), findsOneWidget);
    });
  });
}
