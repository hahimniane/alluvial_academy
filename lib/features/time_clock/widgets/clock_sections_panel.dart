import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

import '../services/clock_sections.dart';

/// The time clock, split into Teaching and Leadership.
///
/// A person with both kinds of work gets a switch; a person with one kind
/// sees that one with no switch. The section shown has its own hours summary,
/// its own clock-in card and its own timesheet list. Only one session runs at
/// a time: while one is running, the other section cannot be clocked into.
class ClockSectionsPanel extends StatefulWidget {
  const ClockSectionsPanel({
    super.key,
    required this.shifts,
    required this.entries,
    required this.shiftBuilder,
    required this.listBuilder,
    required this.onClockIn,
    required this.onClockOut,
    this.runningShift,
    this.programmedShift,
    this.clockLoaded = true,
    this.entriesLoaded = true,
    this.busy = false,
    this.now,
  });

  /// Every class and duty loaded for the person.
  final List<ClockShift> shifts;

  /// Every clock-in loaded for the person, both sections.
  final List<ClockEntry> entries;

  /// The session the person is clocked into, if any.
  final ClockShift? runningShift;

  /// The class or duty set to clock in by itself when it starts.
  final ClockShift? programmedShift;

  /// False until the classes, duties and open session have been read once.
  final bool clockLoaded;

  /// False until the clock-ins have been read once.
  final bool entriesLoaded;

  /// A clock-in is being checked; the button waits.
  final bool busy;

  /// What the clock-in card shows for a class or duty (status, timers).
  final Widget Function(BuildContext context, ClockShift shift) shiftBuilder;

  /// The timesheet list of one section.
  final Widget Function(BuildContext context, ClockSection section) listBuilder;

  /// The clock-in button of a section was pressed.
  final ValueChanged<ClockSection> onClockIn;

  /// The clock-out button of the running session was pressed.
  final ValueChanged<ClockShift> onClockOut;

  final DateTime Function()? now;

  @override
  State<ClockSectionsPanel> createState() => _ClockSectionsPanelState();
}

enum _Attention { none, inProgress, clockInNow }

enum _ClockAction { program, clockIn, clockOut }

class _ClockSectionsPanelState extends State<ClockSectionsPanel> {
  static const _ink = Color(0xff1E293B);
  static const _muted = Color(0xff64748B);
  static const _line = Color(0xffE2E8F0);
  static const _green = Color(0xff10B981);
  static const _amber = Color(0xffF59E0B);

  /// Wide layout: the hours summary beside the clock-in card.
  static const _summaryWidth = 280.0;
  static const _clockCardWidth = 560.0;

  /// The section on screen once the person picked one, or once the first
  /// load settled which section the screen opens on.
  ClockSection? _picked;

  List<ClockEntry>? _summedEntries;
  ClockSection? _summedSection;
  DateTime? _summedDay;
  ClockSectionHours _summed = ClockSectionHours.zero;

  /// The week and month totals only move when the clock-ins, the section or
  /// the day change, so a screen that repaints every second does not add them
  /// up again each time.
  ClockSectionHours _hours(ClockSection section, DateTime now) {
    final local = now.toLocal();
    final day = DateTime(local.year, local.month, local.day);
    if (!identical(_summedEntries, widget.entries) ||
        _summedSection != section ||
        _summedDay != day) {
      _summedEntries = widget.entries;
      _summedSection = section;
      _summedDay = day;
      _summed = sumClockSectionHours(widget.entries, section, now);
    }
    return _summed;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final now = (widget.now ?? DateTime.now)();
    final running = widget.runningShift;
    final programmed = running == null ? widget.programmedShift : null;

    final shown = <ClockSection, ClockShift?>{
      for (final section in ClockSection.values)
        section: running?.section == section
            ? running
            : programmed?.section == section
                ? programmed
                : clockShiftToClockInto(widget.shifts, section, now),
    };
    // A section asks for attention when its session runs or when it has a
    // class or duty to clock into, the latter also while the other section's
    // session is still open: its clock-out then comes first.
    final attention = <ClockSection, _Attention>{
      for (final section in ClockSection.values)
        section: running?.section == section
            ? _Attention.inProgress
            : shown[section] != null
                ? _Attention.clockInNow
                : _Attention.none,
    };

    final held = clockSectionsHeld(
      shifts: [
        ...widget.shifts.map((shift) => shift.section),
        if (running != null) running.section,
        if (programmed != null) programmed.section,
      ],
      entries: widget.entries.map((entry) => entry.section),
    );
    final opening = openingClockSection(
      held: held,
      running: running?.section,
      clockable: {
        for (final section in ClockSection.values)
          if (attention[section] == _Attention.clockInNow) section,
      },
    );
    if (_picked == null && widget.clockLoaded && widget.entriesLoaded) {
      _picked = opening;
    }
    var selected = _picked ?? opening;
    if (!held.contains(selected)) selected = held.first;

    final hours = _hours(selected, now);

    return LayoutBuilder(
      builder: (context, constraints) {
        final compact = constraints.maxWidth < 700;
        final gutter = compact ? 12.0 : 16.0;
        final summary = _buildSummary(l10n, selected, hours, compact: compact);
        final clockCard = _buildClockCard(l10n, selected, shown[selected]);
        final actionBar =
            _buildActionBar(l10n, selected, shown[selected], running, now);
        // The timesheet list always keeps room under the summary and the
        // clock-in card; on a short screen those scroll instead. The clock
        // button stays out of that scrolling part, so it is on screen however
        // short the screen is.
        final height = constraints.maxHeight;
        final headerLimit = height.isFinite
            ? (height - 300 > height * 0.5 ? height - 300 : height * 0.5)
            : double.infinity;

        return Column(
          children: [
            Container(
              width: double.infinity,
              decoration: BoxDecoration(
                color: Colors.white,
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.04),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: ConstrainedBox(
                constraints: BoxConstraints(maxHeight: headerLimit),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Flexible(
                      child: SingleChildScrollView(
                        // The button below brings its own gap, which also
                        // stays when the card above it is cut by scrolling.
                        padding: EdgeInsets.fromLTRB(
                          gutter,
                          gutter,
                          gutter,
                          actionBar == null ? gutter : 0,
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (held.length > 1) ...[
                              _buildSwitch(l10n, selected, attention),
                              SizedBox(height: gutter),
                            ],
                            if (compact) ...[
                              summary,
                              SizedBox(height: gutter),
                              clockCard,
                            ] else
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  SizedBox(
                                    width: _summaryWidth,
                                    child: summary,
                                  ),
                                  SizedBox(width: gutter),
                                  Flexible(
                                    child: ConstrainedBox(
                                      constraints: const BoxConstraints(
                                        maxWidth: _clockCardWidth,
                                      ),
                                      child: clockCard,
                                    ),
                                  ),
                                ],
                              ),
                          ],
                        ),
                      ),
                    ),
                    if (actionBar != null)
                      Padding(
                        padding:
                            EdgeInsets.fromLTRB(gutter, 10, gutter, gutter),
                        child: compact
                            ? actionBar
                            // Under the clock-in card, as wide as it is.
                            : Row(
                                children: [
                                  SizedBox(width: _summaryWidth + gutter),
                                  Flexible(
                                    child: ConstrainedBox(
                                      constraints: const BoxConstraints(
                                        maxWidth: _clockCardWidth,
                                      ),
                                      child: actionBar,
                                    ),
                                  ),
                                ],
                              ),
                      ),
                  ],
                ),
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 16),
                child: widget.listBuilder(context, selected),
              ),
            ),
          ],
        );
      },
    );
  }

  String _name(AppLocalizations l10n, ClockSection section) =>
      section == ClockSection.teaching
          ? l10n.clockSectionTeaching
          : l10n.clockSectionLeadership;

  Widget _buildSwitch(
    AppLocalizations l10n,
    ClockSection selected,
    Map<ClockSection, _Attention> attention,
  ) {
    return SegmentedButton<ClockSection>(
      segments: [
        for (final section in ClockSection.values)
          ButtonSegment(
            value: section,
            icon: Icon(
              section == ClockSection.teaching
                  ? Icons.school_outlined
                  : Icons.groups_outlined,
              size: 18,
            ),
            label: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  _name(l10n, section),
                  style: GoogleFonts.inter(
                      fontSize: 13, fontWeight: FontWeight.w600),
                ),
                if (attention[section] != _Attention.none) ...[
                  const SizedBox(width: 6),
                  _buildDot(l10n, attention[section]!),
                ],
              ],
            ),
          ),
      ],
      selected: {selected},
      showSelectedIcon: false,
      onSelectionChanged: (selection) =>
          setState(() => _picked = selection.first),
    );
  }

  Widget _buildDot(AppLocalizations l10n, _Attention attention) {
    final inProgress = attention == _Attention.inProgress;
    final label =
        inProgress ? l10n.clockSectionInProgress : l10n.clockSectionClockInNow;
    return Tooltip(
      message: label,
      child: Container(
        width: 8,
        height: 8,
        decoration: BoxDecoration(
          color: inProgress ? _green : _amber,
          shape: BoxShape.circle,
        ),
      ),
    );
  }

  BoxDecoration get _cardDecoration => BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _line),
      );

  Widget _buildCardTitle(String text) => Text(
        text,
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
        style: GoogleFonts.inter(
          fontSize: 13,
          fontWeight: FontWeight.w600,
          color: _muted,
        ),
      );

  Widget _buildSummary(
    AppLocalizations l10n,
    ClockSection section,
    ClockSectionHours hours, {
    required bool compact,
  }) {
    final title = _buildCardTitle(section == ClockSection.teaching
        ? l10n.clockSectionTeachingHours
        : l10n.clockSectionLeadershipHours);
    final week = _buildFigure(l10n.shiftThisWeek, hours.week);
    final month = _buildFigure(l10n.clockSectionThisMonth, hours.month);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: _cardDecoration,
      child: compact
          ? Row(
              children: [
                Expanded(child: title),
                const SizedBox(width: 12),
                week,
                const SizedBox(width: 16),
                month,
              ],
            )
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                title,
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(child: week),
                    const SizedBox(width: 12),
                    Expanded(child: month),
                  ],
                ),
              ],
            ),
    );
  }

  Widget _buildFigure(String label, Duration value) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (widget.entriesLoaded)
          Text(
            formatClockHours(value),
            style: GoogleFonts.inter(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: _ink,
            ),
          )
        else
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 6),
            child: SizedBox(
              width: 16,
              height: 16,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
          ),
        Text(
          label,
          style: GoogleFonts.inter(fontSize: 11, color: _muted),
        ),
      ],
    );
  }

  Widget _buildClockCard(
    AppLocalizations l10n,
    ClockSection section,
    ClockShift? shift,
  ) {
    final teaching = section == ClockSection.teaching;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: _cardDecoration,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _buildCardTitle(teaching
              ? l10n.clockSectionTeachingClockIn
              : l10n.clockSectionLeadershipClockIn),
          const SizedBox(height: 10),
          if (!widget.clockLoaded)
            const Center(
              child: SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            )
          else if (shift == null)
            Text(
              teaching ? l10n.clockSectionNoClass : l10n.clockSectionNoDuty,
              style: GoogleFonts.inter(fontSize: 13, color: _muted),
            )
          else
            widget.shiftBuilder(context, shift),
        ],
      ),
    );
  }

  /// The clock button of the section shown (clock out, clock in or program)
  /// and, while a session of the other section runs, why it is switched off.
  /// Null when the section has nothing to press.
  ///
  /// It sits under the scrolling part of the header and never inside it:
  /// people are paid from their clock-outs, so the button is always on
  /// screen without scrolling.
  Widget? _buildActionBar(
    AppLocalizations l10n,
    ClockSection section,
    ClockShift? shift,
    ClockShift? running,
    DateTime now,
  ) {
    if (!widget.clockLoaded || shift == null) return null;

    _ClockAction? action;
    var blocked = false;
    if (running != null && running.id == shift.id) {
      action = _ClockAction.clockOut;
    } else if (widget.programmedShift?.id != shift.id || running != null) {
      if (now.isBefore(shift.start)) {
        action = _ClockAction.program;
      } else if (now.isBefore(shift.end)) {
        action = _ClockAction.clockIn;
      }
      blocked = running != null;
    }
    if (action == null) return null;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _buildActionButton(l10n, section, shift, action, blocked),
        if (blocked && running != null) ...[
          const SizedBox(height: 8),
          Text(
            l10n.clockSectionClockOutFirst(running.name),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w500,
              color: _muted,
            ),
          ),
        ],
      ],
    );
  }

  Widget _buildActionButton(
    AppLocalizations l10n,
    ClockSection section,
    ClockShift shift,
    _ClockAction action,
    bool blocked,
  ) {
    final Color color;
    final IconData icon;
    final String label;
    switch (action) {
      case _ClockAction.program:
        color = const Color(0xff3B82F6);
        icon = Icons.schedule;
        label = l10n.clockInProgram;
      case _ClockAction.clockIn:
        color = _green;
        icon = Icons.touch_app;
        label = l10n.clockInNow;
      case _ClockAction.clockOut:
        color = const Color(0xffEF4444);
        icon = Icons.logout_rounded;
        label = l10n.clockOut;
    }

    VoidCallback? onPressed;
    if (!widget.busy && !blocked) {
      onPressed = action == _ClockAction.clockOut
          ? () => widget.onClockOut(shift)
          : () => widget.onClockIn(section);
    }

    return SizedBox(
      height: 48,
      child: ElevatedButton(
        onPressed: onPressed,
        style: ElevatedButton.styleFrom(
          backgroundColor: color,
          foregroundColor: Colors.white,
          elevation: 0,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 20),
        ),
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          mainAxisSize: MainAxisSize.min,
          children: [
            if (widget.busy)
              const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(
                  strokeWidth: 2.5,
                  valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
                ),
              )
            else
              Icon(icon, size: 20),
            const SizedBox(width: 10),
            Flexible(
              child: Text(
                widget.busy ? l10n.processing : label,
                overflow: TextOverflow.ellipsis,
                style: GoogleFonts.inter(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
