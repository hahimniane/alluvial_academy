import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:alluwalacademyadmin/features/shift_management/models/teaching_shift.dart';
import 'package:alluwalacademyadmin/features/shift_management/enums/shift_enums.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

class TimelineShiftCard extends StatelessWidget {
  final TeachingShift shift;
  final bool isLast;
  final VoidCallback onTap;
  final VoidCallback? onClockIn;
  final VoidCallback? onClockOut;
  final VoidCallback? onCancelProgram;
  final bool showClockInButtons;
  final bool isProgrammed;
  final String? countdownText;

  /// The teacher asked to pause this class and an admin has not answered yet.
  final bool pauseRequested;

  const TimelineShiftCard({
    super.key,
    required this.shift,
    this.isLast = false,
    required this.onTap,
    this.onClockIn,
    this.onClockOut,
    this.onCancelProgram,
    this.showClockInButtons = true,
    this.isProgrammed = false,
    this.countdownText,
    this.pauseRequested = false,
  });

  @override
  Widget build(BuildContext context) {
    // 1. Snapshot time once for consistency across the entire widget build
    final now = DateTime.now();

    // 2. Get visual configuration (colors, text) based on current state
    final config = _getVisualConfig(context, now);

    // 3. Pre-calculate time strings
    final startTime = DateFormat('HH:mm').format(shift.shiftStart);
    final endTime = DateFormat('HH:mm').format(shift.shiftEnd);
    final durationHrs =
        (shift.shiftEnd.difference(shift.shiftStart).inMinutes / 60)
            .toStringAsFixed(1);

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          // --- TIME COLUMN ---
          SizedBox(
            width: 60,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  startTime,
                  style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: const Color(0xFF1E293B),
                  ),
                ),
                Text(
                  endTime,
                  style: GoogleFonts.inter(
                    fontSize: 12,
                    color: const Color(0xFF94A3B8), // Standardized grey
                  ),
                ),
              ],
            ),
          ),

          // --- TIMELINE LINE ---
          // Use fixed-height connector to avoid Expanded inside unbounded Column
          // (Column has no height constraint inside IntrinsicHeight→Row, which caused
          // "BoxConstraints forces an infinite height".)
          SizedBox(
            width: 30,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 12,
                  height: 12,
                  decoration: BoxDecoration(
                    color: Colors.white,
                    border: Border.all(color: config.primaryColor, width: 3),
                    shape: BoxShape.circle,
                  ),
                ),
                if (!isLast)
                  Container(
                    width: 2,
                    height: 32,
                    margin: const EdgeInsets.only(top: 4),
                    color: Colors.grey.shade200,
                  ),
              ],
            ),
          ),

          // --- MAIN CARD ---
          Expanded(
            child: GestureDetector(
              onTap: onTap,
              child: Container(
                margin: const EdgeInsets.only(bottom: 24),
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  boxShadow: [
                    BoxShadow(
                      color: const Color(0xFF64748B).withOpacity(0.08),
                      blurRadius: 10,
                      offset: const Offset(0, 4),
                    ),
                  ],
                  // Left colored border indicating status
                  border: Border(
                      left: BorderSide(color: config.primaryColor, width: 4)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Header: Student Names (Most Important) and Status Badge
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              // Student Names - Prominently displayed (pre-calculated for performance)
                              Text(
                                shift
                                    .uiStudentNames, // Use pre-calculated value
                                style: GoogleFonts.inter(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700,
                                  color: const Color(0xFF1E293B),
                                ),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                              // Subject below student names (smaller, secondary)
                              if (shift
                                  .effectiveSubjectDisplayName.isNotEmpty) ...[
                                const SizedBox(height: 4),
                                Text(
                                  shift.effectiveSubjectDisplayName,
                                  style: GoogleFonts.inter(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w500,
                                    color: const Color(0xFF64748B),
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        _buildStatusBadge(config),
                      ],
                    ),

                    const SizedBox(height: 8),

                    // Info Row: Duration - Use Wrap to prevent overflow
                    Wrap(
                      spacing: 12,
                      runSpacing: 4,
                      children: [
                        _buildInfoIcon(
                            Icons.timer_outlined, "$durationHrs hrs"),
                        if (shift.isClockedIn)
                          _buildInfoIcon(
                            Icons.access_time,
                            AppLocalizations.of(context)!
                                .shiftElapsedTime(_activeSessionElapsed(now)),
                          ),
                        if (pauseRequested) _buildPauseRequestedChip(context),
                      ],
                    ),

                    // Action Buttons
                    const SizedBox(height: 12),
                    _buildActionButtons(context, now),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  // --- HELPER WIDGETS ---

  Widget _buildStatusBadge(_VisualConfig config) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: config.bgColor,
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        config.label,
        style: GoogleFonts.inter(
          fontSize: 10,
          fontWeight: FontWeight.w700,
          color: config.textColor,
        ),
      ),
    );
  }

  Widget _buildPauseRequestedChip(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        color: const Color(0xFFFFFBEB),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        AppLocalizations.of(context)!.pauseRequestedChip,
        style: GoogleFonts.inter(
          fontSize: 10,
          fontWeight: FontWeight.w800,
          color: const Color(0xFFB45309),
        ),
      ),
    );
  }

  Widget _buildInfoIcon(IconData icon, String text) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Icon(icon, size: 16, color: const Color(0xFF64748B)),
        const SizedBox(width: 4),
        Text(
          text,
          style:
              GoogleFonts.inter(fontSize: 13, color: const Color(0xFF64748B)),
        ),
      ],
    );
  }

  String _activeSessionElapsed(DateTime now) {
    final clockIn = shift.clockInTime ?? shift.shiftStart;
    final effectiveStart =
        clockIn.isBefore(shift.shiftStart) ? shift.shiftStart : clockIn;
    final elapsed = now.isBefore(effectiveStart)
        ? Duration.zero
        : now.difference(effectiveStart);
    return _formatElapsedDuration(elapsed);
  }

  String _formatElapsedDuration(Duration duration) {
    String twoDigits(int value) => value.toString().padLeft(2, '0');
    final hours = twoDigits(duration.inHours);
    final minutes = twoDigits(duration.inMinutes.remainder(60));
    final seconds = twoDigits(duration.inSeconds.remainder(60));
    return '$hours:$minutes:$seconds';
  }

  Widget _buildActionButtons(BuildContext context, DateTime now) {
    final canClockIn = _checkCanClockIn(now);
    final canProgramClockIn = _checkCanProgramClockIn(now);
    final isActive = shift.isClockedIn;
    final isUpcoming = _checkIsUpcoming(now);

    // 1. Hidden on Home Screen (unless active or programmed)
    if (!showClockInButtons && !isActive && !isProgrammed) {
      return const SizedBox.shrink();
    }

    // 2. Active State (Clock Out) - MUST check this FIRST before canClockIn
    if (isActive) {
      return _buildButton(
        label: AppLocalizations.of(context)!.clockOut,
        icon: Icons.logout,
        color: const Color(0xFFEF4444),
        onPressed: onClockOut ?? onTap,
      );
    }

    // 3. PROGRAMMED State - Show countdown and cancel button
    if (isProgrammed) {
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Countdown display
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 16),
            decoration: BoxDecoration(
              color: const Color(0xFFEFF6FF),
              borderRadius: BorderRadius.circular(8),
              border:
                  Border.all(color: const Color(0xFF3B82F6).withOpacity(0.3)),
            ),
            child: Column(
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        valueColor:
                            AlwaysStoppedAnimation<Color>(Color(0xFF3B82F6)),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      countdownText ?? 'Programmed...',
                      style: GoogleFonts.inter(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: const Color(0xFF3B82F6),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 8),
          // Cancel button
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: onCancelProgram,
              icon: const Icon(Icons.close, size: 16),
              label: Text(
                AppLocalizations.of(context)!.commonCancel,
                style: GoogleFonts.inter(
                    fontSize: 12, fontWeight: FontWeight.w600),
              ),
              style: OutlinedButton.styleFrom(
                foregroundColor: const Color(0xFF64748B),
                padding: const EdgeInsets.symmetric(vertical: 8),
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8)),
                side: const BorderSide(color: Color(0xFFE2E8F0)),
              ),
            ),
          ),
        ],
      );
    }

    // 4. Ready State (Clock In) - Shift has started AND user is NOT already clocked in
    // IMPORTANT: Only show Clock In button if shift is NOT already clocked in
    if (canClockIn && !isActive) {
      return _buildButton(
        label: AppLocalizations.of(context)!.clockInNow,
        icon: Icons.login,
        color: const Color(0xFF10B981),
        onPressed: onClockIn ?? onTap,
      );
    }

    // 5. Programming Window (Can program clock-in) - Before shift starts
    if (canProgramClockIn) {
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          _buildButton(
            label: AppLocalizations.of(context)!.clockInProgram,
            icon: Icons.schedule_send,
            color: const Color(0xFF3B82F6),
            onPressed: onClockIn ?? onTap, // Will start programmed clock-in
          ),
          const SizedBox(height: 4),
          Text(
            "Will clock in at ${DateFormat('h:mm a').format(shift.shiftStart)}",
            style: GoogleFonts.inter(
              fontSize: 11,
              color: const Color(0xFF64748B),
            ),
            textAlign: TextAlign.center,
          ),
        ],
      );
    }

    // 6. Upcoming State (Disabled)
    if (isUpcoming) {
      return _buildButton(
        label: AppLocalizations.of(context)!.timelineShiftClockinnotyet,
        icon: Icons.schedule,
        color: const Color(0xFF94A3B8),
        bgColor: const Color(0xFFE2E8F0),
        onPressed: null, // Disabled
      );
    }

    // 7. Default (View Details)
    return SizedBox(
      width: double.infinity,
      child: OutlinedButton.icon(
        onPressed: onTap,
        icon: const Icon(Icons.visibility_outlined, size: 18),
        label: Text(
          AppLocalizations.of(context)!.shiftViewDetails,
          style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600),
        ),
        style: OutlinedButton.styleFrom(
          foregroundColor: const Color(0xFF64748B),
          padding: const EdgeInsets.symmetric(vertical: 10),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          side: const BorderSide(color: Color(0xFFE2E8F0)),
        ),
      ),
    );
  }

  Widget _buildButton({
    required String label,
    required IconData icon,
    required Color color,
    Color? bgColor,
    VoidCallback? onPressed,
  }) {
    return SizedBox(
      width: double.infinity,
      child: ElevatedButton.icon(
        onPressed: onPressed,
        icon: Icon(icon, size: 18),
        label: Text(
          label,
          style: GoogleFonts.inter(fontSize: 13, fontWeight: FontWeight.w600),
        ),
        style: ElevatedButton.styleFrom(
          backgroundColor: bgColor ?? color,
          foregroundColor: bgColor != null ? color : Colors.white,
          disabledBackgroundColor: const Color(0xFFE2E8F0),
          disabledForegroundColor: const Color(0xFF94A3B8),
          padding: const EdgeInsets.symmetric(vertical: 10),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
          elevation: 0,
        ),
      ),
    );
  }

  // --- LOGIC HELPERS ---
  // NOTE: _formatStudentNames() removed - now using shift.uiStudentNames (pre-calculated)

  bool _checkCanClockIn(DateTime now) {
    if (shift.isClockedIn) {
      return false;
    }

    // No actual early clock-in - only at exact start time or after
    return (now.isAtSameMomentAs(shift.shiftStart) ||
            now.isAfter(shift.shiftStart)) &&
        now.isBefore(shift.shiftEnd) &&
        (shift.status == ShiftStatus.scheduled ||
            shift.status == ShiftStatus.active);
  }

  bool _checkCanProgramClockIn(DateTime now) {
    if (shift.isClockedIn) {
      return false;
    }

    // Can program clock-in in the 1-minute window before start
    final programmingWindowStart =
        shift.shiftStart.subtract(const Duration(minutes: 1));
    return (now.isAfter(programmingWindowStart) ||
            now.isAtSameMomentAs(programmingWindowStart)) &&
        now.isBefore(shift.shiftStart) &&
        (shift.status == ShiftStatus.scheduled ||
            shift.status == ShiftStatus.active);
  }

  bool _checkIsUpcoming(DateTime now) {
    return shift.shiftStart.isAfter(now) &&
        shift.status == ShiftStatus.scheduled;
  }

  // --- VISUAL CONFIGURATION ---

  _VisualConfig _getVisualConfig(BuildContext context, DateTime now) {
    // 0. Show PROGRAMMED if this shift is programmed
    if (isProgrammed) {
      return _VisualConfig(
        primaryColor: const Color(0xFF3B82F6),
        bgColor: const Color(0xFFDBEAFE),
        textColor: const Color(0xFF1E40AF),
        label: AppLocalizations.of(context)!.timelineShiftProgrammed,
      );
    }

    // 1. Force Green if actually clocked in
    if (shift.isClockedIn) {
      return _VisualConfig(
        primaryColor: const Color(0xFF10B981),
        bgColor: const Color(0xFFDCFCE7),
        textColor: const Color(0xFF166534),
        label: AppLocalizations.of(context)!.dashboardInProgress,
      );
    }

    // 2. Handle standard statuses
    switch (shift.status) {
      case ShiftStatus.active:
        return _VisualConfig(
          primaryColor: const Color(0xFF10B981),
          bgColor: const Color(0xFFDCFCE7),
          textColor: const Color(0xFF166534),
          label: AppLocalizations.of(context)!.timelineShiftActive,
        );
      case ShiftStatus.completed:
      case ShiftStatus.fullyCompleted:
        return _VisualConfig(
          primaryColor: const Color(0xFF8B5CF6),
          bgColor: const Color(0xFFF3E8FF),
          textColor: const Color(0xFF6B21A8),
          label: AppLocalizations.of(context)!.timelineShiftCompleted,
        );
      case ShiftStatus.partiallyCompleted:
        return _VisualConfig(
          primaryColor: const Color(0xFFF59E0B),
          bgColor: const Color(0xFFFEF3C7),
          textColor: const Color(0xFFB45309),
          label: AppLocalizations.of(context)!.timelineShiftPartial,
        );
      case ShiftStatus.missed:
        return _VisualConfig(
          primaryColor: const Color(0xFFEF4444),
          bgColor: const Color(0xFFFEE2E2),
          textColor: const Color(0xFF991B1B),
          label: AppLocalizations.of(context)!.timelineShiftMissed,
        );
      case ShiftStatus.cancelled:
        if (shift.isPaused) {
          return _VisualConfig(
            primaryColor: const Color(0xFFD97706),
            bgColor: const Color(0xFFFEF3C7),
            textColor: const Color(0xFFB45309),
            label: AppLocalizations.of(context)!
                .shiftStatusPaused
                .toUpperCase(),
          );
        }
        return _VisualConfig(
          primaryColor: const Color(0xFF9CA3AF),
          bgColor: const Color(0xFFF3F4F6),
          textColor: const Color(0xFF374151),
          label: AppLocalizations.of(context)!.timelineShiftCancelled,
        );
      default:
        // 3. Handle Scheduled dynamic states (Missed vs Ready vs Upcoming)
        if (shift.shiftEnd.isBefore(now) &&
            shift.status == ShiftStatus.scheduled) {
          return _VisualConfig(
            primaryColor: const Color(0xFFEF4444),
            bgColor: const Color(0xFFFEE2E2),
            textColor: const Color(0xFF991B1B),
            label: AppLocalizations.of(context)!.timelineShiftMissed,
          );
        } else if (_checkCanClockIn(now)) {
          return _VisualConfig(
            primaryColor: const Color(0xFF10B981),
            bgColor: const Color(0xFFDCFCE7),
            textColor: const Color(0xFF166534),
            label: AppLocalizations.of(context)!.timelineShiftReady,
          );
        } else {
          return _VisualConfig(
            primaryColor: const Color(0xFF0386FF),
            bgColor: const Color(0xFFDBEAFE),
            textColor: const Color(0xFF1E40AF),
            label: AppLocalizations.of(context)!.timelineShiftUpcoming,
          );
        }
    }
  }
}

// Simple data class to hold display styles
class _VisualConfig {
  final Color primaryColor;
  final Color bgColor;
  final Color textColor;
  final String label;

  const _VisualConfig({
    required this.primaryColor,
    required this.bgColor,
    required this.textColor,
    required this.label,
  });
}
