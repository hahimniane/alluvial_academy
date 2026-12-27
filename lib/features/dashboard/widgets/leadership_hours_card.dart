import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../../l10n/app_localizations.dart';

/// Leadership hours and earnings on the teacher home, apart from the teaching
/// figures: this week and this month, each with its hours and what they earn.
class LeadershipHoursCard extends StatelessWidget {
  const LeadershipHoursCard({
    super.key,
    required this.weekHours,
    required this.monthHours,
    required this.weekEarnings,
    required this.monthEarnings,
    this.payPending = false,
  });

  /// Hours as shown, for instance `3h 30m`.
  final String weekHours;
  final String monthHours;

  final double weekEarnings;
  final double monthEarnings;

  /// Some of the month's leadership pay still waits for approval.
  final bool payPending;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFFE2E8F0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.groups_outlined,
                  size: 16, color: Color(0xFF6D28D9)),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  l10n.clockSectionLeadershipHours,
                  style: GoogleFonts.inter(
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    color: const Color(0xFF1E293B),
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (payPending)
                Container(
                  margin: const EdgeInsets.only(left: 8),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFBBF24),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.pending,
                          size: 12, color: Color(0xFF78350F)),
                      const SizedBox(width: 4),
                      Text(
                        l10n.pendingapprovals,
                        style: GoogleFonts.inter(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: const Color(0xFF78350F),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: _period(l10n.shiftThisWeek, weekHours, weekEarnings),
              ),
              Container(width: 1, height: 30, color: const Color(0xFFE2E8F0)),
              Expanded(
                child: _period(
                  l10n.clockSectionThisMonth,
                  monthHours,
                  monthEarnings,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _period(String label, String hours, double earnings) {
    final money = earnings.toStringAsFixed(2);
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Wrap(
          alignment: WrapAlignment.center,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          children: [
            Text(
              hours,
              style: GoogleFonts.inter(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: const Color(0xFF1E293B),
              ),
            ),
            Text(
              '\$$money',
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: const Color(0xFF059669),
              ),
            ),
          ],
        ),
        Text(
          label,
          style: GoogleFonts.inter(
            fontSize: 9,
            color: const Color(0xFF64748B),
          ),
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ],
    );
  }
}

/// Says on a clock-in card which kind of work it clocks: Teaching or
/// Leadership. [onColor] is for a card with a coloured background.
class ClockSectionChip extends StatelessWidget {
  const ClockSectionChip({
    super.key,
    required this.leadership,
    this.onColor = false,
  });

  final bool leadership;
  final bool onColor;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final Color background;
    final Color foreground;
    if (onColor) {
      background = Colors.white.withValues(alpha: 0.2);
      foreground = Colors.white;
    } else if (leadership) {
      background = const Color(0xFFEDE9FE);
      foreground = const Color(0xFF6D28D9);
    } else {
      background = const Color(0xFFCCFBF1);
      foreground = const Color(0xFF0F766E);
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Text(
        leadership ? l10n.clockSectionLeadership : l10n.clockSectionTeaching,
        style: GoogleFonts.inter(
          fontSize: 10,
          fontWeight: FontWeight.w700,
          color: foreground,
        ),
      ),
    );
  }
}
