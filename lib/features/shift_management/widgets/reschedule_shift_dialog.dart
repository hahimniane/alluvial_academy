import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:intl/intl.dart';
import 'package:alluwalacademyadmin/features/shift_management/models/teaching_shift.dart';
import '../../../core/utils/timezone_utils.dart';
import '../../../core/widgets/timezone_selector_field.dart';
import 'package:alluwalacademyadmin/core/utils/app_logger.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import '../services/shift_service.dart';
import 'teacher_clash_widgets.dart';

/// Dialog for teachers to directly reschedule shifts
class RescheduleShiftDialog extends StatefulWidget {
  final TeachingShift shift;

  /// Replaces the Firestore lookup in tests.
  final TeacherClashLookup? findClash;

  const RescheduleShiftDialog({
    super.key,
    required this.shift,
    this.findClash,
  });

  @override
  State<RescheduleShiftDialog> createState() => _RescheduleShiftDialogState();
}

class _RescheduleShiftDialogState extends State<RescheduleShiftDialog> {
  DateTime? _newStartTime;
  DateTime? _newEndTime;
  final TextEditingController _reasonController = TextEditingController();
  bool _isLoading = false;
  String _selectedTimezone = 'UTC';
  String? _teacherTimezone;
  TeachingShift? _clash;
  int _clashCheck = 0;

  @override
  void initState() {
    super.initState();
    _loadTeacherTimezone();
  }

  @override
  void dispose() {
    _reasonController.dispose();
    super.dispose();
  }

  Future<void> _loadTeacherTimezone() async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) return;

      final userDoc = await FirebaseFirestore.instance
          .collection('users')
          .doc(user.uid)
          .get();

      if (userDoc.exists) {
        final timezone = userDoc.data()?['timezone'] as String?;
        setState(() {
          _teacherTimezone = timezone;
          _selectedTimezone = timezone ?? widget.shift.teacherTimezone;
        });
        _checkClash();
      } else {
        setState(() {
          _selectedTimezone = widget.shift.teacherTimezone;
        });
      }
    } catch (e) {
      AppLogger.error('Error loading teacher timezone: $e');
      setState(() {
        _selectedTimezone = widget.shift.teacherTimezone;
      });
    }
  }

  /// Looks for another class at the picked time. Only the answer to the latest
  /// pick is kept.
  Future<void> _checkClash() async {
    final check = ++_clashCheck;
    if (_clash != null) setState(() => _clash = null);

    final start = _newStartTime;
    final end = _newEndTime;
    if (start == null || end == null || !end.isAfter(start)) return;

    DateTime toUtc(DateTime t) => TimezoneUtils.convertToUtc(
        DateTime(t.year, t.month, t.day, t.hour, t.minute), _selectedTimezone);

    try {
      final lookup = widget.findClash ??
          (DateTime from, DateTime to) => ShiftService.findTeacherClash(
                teacherId: widget.shift.teacherId,
                start: from,
                end: to,
                excludeShiftId: widget.shift.id,
              );
      final clash = await lookup(toUtc(start), toUtc(end));
      if (!mounted || check != _clashCheck) return;
      setState(() => _clash = clash);
    } catch (e) {
      AppLogger.error('Error checking for a clashing class: $e');
    }
  }

  String _clashMessage(TeachingShift clash) {
    final timezone = _teacherTimezone ?? widget.shift.teacherTimezone;
    String time(DateTime t) => DateFormat('h:mm a')
        .format(TimezoneUtils.convertToTimezone(t, timezone));
    return AppLocalizations.of(context)!.teacherClashPickDifferentTime(
        clash.displayName, time(clash.shiftStart), time(clash.shiftEnd));
  }

  Future<void> _submitRescheduleRequest() async {
    if (_newStartTime == null || _newEndTime == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context)!.pleaseSelectBothStartAndEnd),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    if (_newEndTime!.isBefore(_newStartTime!)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context)!.endTimeMustBeAfterStart),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    final windowLength = _newEndTime!.difference(_newStartTime!);
    if (windowLength > const Duration(hours: 12)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
              'That window is ${windowLength.inHours} hours long — check that '
              'the end date matches the start date.'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    // A reschedule moves the class, it never makes it longer — the scheduled
    // window is also the pay window.
    final originalLength =
        widget.shift.shiftEnd.difference(widget.shift.shiftStart);
    if (originalLength > Duration.zero && windowLength > originalLength) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
              'A reschedule keeps the class the same length '
              '(${originalLength.inMinutes} minutes) — pick an end time '
              '${originalLength.inMinutes} minutes after the start.'),
          backgroundColor: Colors.red,
        ),
      );
      return;
    }

    setState(() => _isLoading = true);

    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) throw Exception('Not authenticated');

      final modificationReason = _reasonController.text.trim();

      // Convert selected times from selected timezone to UTC
      // The _newStartTime and _newEndTime are in the selected timezone
      final naiveStart = DateTime(
        _newStartTime!.year,
        _newStartTime!.month,
        _newStartTime!.day,
        _newStartTime!.hour,
        _newStartTime!.minute,
      );

      final naiveEnd = DateTime(
        _newEndTime!.year,
        _newEndTime!.month,
        _newEndTime!.day,
        _newEndTime!.hour,
        _newEndTime!.minute,
      );

      // Convert to UTC using the selected timezone
      final utcStart =
          TimezoneUtils.convertToUtc(naiveStart, _selectedTimezone);
      final utcEnd = TimezoneUtils.convertToUtc(naiveEnd, _selectedTimezone);

      // Call Cloud Function to reschedule (handles permissions, audit trail, and lifecycle tasks)
      final callable = FirebaseFunctions.instance.httpsCallable('teacherRescheduleShift');
      final result = await callable.call<Map<String, dynamic>>({
        'shiftId': widget.shift.id,
        'newStartTime': utcStart.toIso8601String(),
        'newEndTime': utcEnd.toIso8601String(),
        'timezone': _selectedTimezone,
        'reason': modificationReason.isNotEmpty
            ? modificationReason
            : 'Schedule adjustment requested by teacher',
      });

      final data = result.data;
      if (data['success'] != true) {
        throw Exception(data['message'] ?? 'Failed to reschedule shift');
      }

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              modificationReason.isNotEmpty
                  ? 'Shift rescheduled successfully! Reason: $modificationReason'
                  : 'Shift rescheduled successfully!',
            ),
            backgroundColor: Colors.green,
            duration: const Duration(seconds: 3),
          ),
        );
        Navigator.pop(context, true); // Return true to indicate refresh needed
      }
    } catch (e) {
      AppLogger.error('Error rescheduling shift: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            // The server explains exactly which rule refused the change (the
            // class would get longer, the time collides with another class,
            // and so on). Show that, because the generic line told the teacher
            // nothing and left them guessing.
            content: Text(_rescheduleFailureMessage(e)),
            backgroundColor: Colors.red,
            duration: const Duration(seconds: 6),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  /// Turns a failed reschedule into something the teacher can act on. Cloud
  /// Functions refusals carry a written reason; anything else falls back to a
  /// plain sentence rather than an error code.
  String _rescheduleFailureMessage(Object error) {
    if (error is FirebaseFunctionsException) {
      final message = (error.message ?? '').trim();
      if (message.isNotEmpty && message.toLowerCase() != 'internal') {
        return message;
      }
      if (error.code == 'unauthenticated') {
        return 'Your session has expired. Sign in again and try once more.';
      }
      if (error.code == 'permission-denied') {
        return 'This class is not assigned to you, so it cannot be moved here.';
      }
      if (error.code == 'not-found') {
        return 'This class no longer exists. Refresh your schedule.';
      }
    }
    final text = error.toString();
    if (text.contains('SocketException') || text.contains('network')) {
      return 'No connection. Check your internet and try again.';
    }
    return 'The class could not be moved. Try again, and tell an admin if it '
        'keeps happening.';
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Container(
        constraints: BoxConstraints(
          maxWidth: 400,
          maxHeight: MediaQuery.of(context).size.height * 0.9,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Header (fixed)
            Container(
              padding: const EdgeInsets.all(20),
              child: Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(8),
                    decoration: BoxDecoration(
                      color: const Color(0xFF0386FF).withOpacity(0.1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: const Icon(Icons.schedule,
                        color: Color(0xFF0386FF), size: 24),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      AppLocalizations.of(context)!.rescheduleShift,
                      style: GoogleFonts.inter(
                        fontSize: 18,
                        fontWeight: FontWeight.w700,
                        color: const Color(0xFF1E293B),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: Colors.orange.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      AppLocalizations.of(context)!.directUpdate,
                      style: GoogleFonts.inter(
                        fontSize: 10,
                        fontWeight: FontWeight.w600,
                        color: Colors.orange.shade700,
                      ),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 20),
                    onPressed: () => Navigator.pop(context),
                    padding: EdgeInsets.zero,
                    constraints: const BoxConstraints(),
                  ),
                ],
              ),
            ),
            // Scrollable content
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Current Schedule
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF8FAFC),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: const Color(0xFFE2E8F0)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppLocalizations.of(context)!.currentSchedule,
                            style: GoogleFonts.inter(
                              fontSize: 12,
                              color: const Color(0xFF6B7280),
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            '${DateFormat('MMM d, h:mm a').format(widget.shift.shiftStart)} - ${DateFormat('h:mm a').format(widget.shift.shiftEnd)}',
                            style: GoogleFonts.inter(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: const Color(0xFF1E293B),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 20),

                    // Timezone Selection
                    _buildTimezoneSelection(),
                    const SizedBox(height: 20),

                    // New Start Time
                    Text(
                      AppLocalizations.of(context)!.newStartTime,
                      style: GoogleFonts.inter(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFF374151),
                      ),
                    ),
                    const SizedBox(height: 8),
                    _buildTimePicker(
                      'Start Time',
                      _newStartTime ??
                          TimezoneUtils.convertToTimezone(
                              widget.shift.shiftStart, _selectedTimezone),
                      (time) {
                        setState(() {
                          _newStartTime = time;
                          // Keep the class the same length: moving the start
                          // moves the end with it (including its date), so the
                          // end can't silently stay on the old day.
                          _newEndTime = time.add(widget.shift.shiftEnd
                              .difference(widget.shift.shiftStart));
                        });
                        _checkClash();
                      },
                    ),
                    const SizedBox(height: 16),

                    // New End Time
                    Text(
                      AppLocalizations.of(context)!.newEndTime,
                      style: GoogleFonts.inter(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFF374151),
                      ),
                    ),
                    const SizedBox(height: 8),
                    _buildTimePicker(
                      'End Time',
                      _newEndTime ??
                          TimezoneUtils.convertToTimezone(
                              widget.shift.shiftEnd, _selectedTimezone),
                      (time) {
                        setState(() => _newEndTime = time);
                        _checkClash();
                      },
                    ),
                    if (_clash != null) ...[
                      const SizedBox(height: 8),
                      TeacherClashWarning(message: _clashMessage(_clash!)),
                    ],
                    const SizedBox(height: 16),

                    // Conversion Preview
                    if (_newStartTime != null && _newEndTime != null)
                      _buildConversionPreview(),
                    const SizedBox(height: 16),

                    // Reason
                    Text(
                      AppLocalizations.of(context)!.reasonForReschedulingRequired,
                      style: GoogleFonts.inter(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: const Color(0xFF374151),
                      ),
                    ),
                    const SizedBox(height: 8),
                    SizedBox(
                      height: 100, // Fixed height to prevent overflow
                      child: TextField(
                        controller: _reasonController,
                        maxLines:
                            null, // Allow unlimited lines within the fixed height
                        expands: true, // Fill the available height
                        textAlignVertical: TextAlignVertical.top,
                        decoration: InputDecoration(
                          hintText:
                              AppLocalizations.of(context)!.eGStudentRequestedToMove,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xFFE2E8F0)),
                          ),
                          contentPadding: const EdgeInsets.all(12),
                        ),
                      ),
                    ),

                    const SizedBox(height: 20),
                  ],
                ),
              ),
            ),
            // Footer buttons (fixed)
            Container(
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                border: Border(
                  top: BorderSide(color: Colors.grey.shade200),
                ),
              ),
              child: Column(
                children: [
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton(
                      onPressed: _isLoading || _clash != null
                          ? null
                          : _submitRescheduleRequest,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF0386FF),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                      child: _isLoading
                          ? const SizedBox(
                              height: 20,
                              width: 20,
                              child: CircularProgressIndicator(
                                  strokeWidth: 2, color: Colors.white),
                            )
                          : Text(
                              AppLocalizations.of(context)!.applyChanges,
                              style: GoogleFonts.inter(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Colors.blue.withOpacity(0.1),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: Colors.blue.withOpacity(0.3)),
                    ),
                    child: Row(
                      children: [
                        Icon(Icons.info_outline,
                            size: 16, color: Colors.blue.shade700),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            AppLocalizations.of(context)!.changesWillBeAppliedImmediatelyThe,
                            style: GoogleFonts.inter(
                              fontSize: 11,
                              color: Colors.blue.shade700,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildTimePicker(
      String label, DateTime initialTime, Function(DateTime) onTimeSelected) {
    return InkWell(
      onTap: () async {
        final date = await showDatePicker(
          context: context,
          initialDate: initialTime,
          firstDate: DateTime.now().subtract(const Duration(days: 7)),
          lastDate: DateTime.now().add(const Duration(days: 365)),
        );
        if (date != null) {
          final time = await showTimePicker(
            context: context,
            initialTime: TimeOfDay.fromDateTime(initialTime),
          );
          if (time != null) {
            final selectedDateTime = DateTime(
              date.year,
              date.month,
              date.day,
              time.hour,
              time.minute,
            );
            onTimeSelected(selectedDateTime);
          }
        }
      },
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          border: Border.all(color: const Color(0xFFE2E8F0)),
          borderRadius: BorderRadius.circular(8),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.access_time,
                    size: 20, color: Color(0xFF6B7280)),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    DateFormat('MMM d, h:mm a').format(initialTime),
                    style: GoogleFonts.inter(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: const Color(0xFF1E293B),
                    ),
                  ),
                ),
                const Icon(Icons.arrow_drop_down, color: Color(0xFF6B7280)),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              '${TimezoneUtils.getTimezoneAbbreviation(_selectedTimezone)}',
              style: GoogleFonts.inter(
                fontSize: 11,
                color: const Color(0xFF64748B),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildTimezoneSelection() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Text(
              AppLocalizations.of(context)!.profileTimezone,
              style: GoogleFonts.inter(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: const Color(0xFF374151),
              ),
            ),
            const SizedBox(width: 8),
            Tooltip(
              message: AppLocalizations.of(context)!.theTimezoneForTheTimesYou,
              child: Icon(
                Icons.info_outline,
                size: 16,
                color: const Color(0xFF9CA3AF),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        TimezoneSelectorField(
          selectedTimezone: _selectedTimezone,
          borderRadius: BorderRadius.circular(8),
          borderColor: const Color(0xFFE2E8F0),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          textStyle: GoogleFonts.inter(
            color: const Color(0xFF111827),
            fontSize: 14,
          ),
          onTimezoneSelected: (value) {
            setState(() => _selectedTimezone = value);
            _checkClash();
          },
        ),
      ],
    );
  }

  Widget _buildConversionPreview() {
    if (_newStartTime == null || _newEndTime == null) {
      return const SizedBox.shrink();
    }

    // Get teacher's timezone for comparison
    final teacherTz = _teacherTimezone ?? widget.shift.teacherTimezone;
    if (teacherTz == _selectedTimezone) {
      return const SizedBox.shrink();
    }

    // Convert selected times (in selected timezone) to teacher's timezone
    final naiveStart = DateTime(
      _newStartTime!.year,
      _newStartTime!.month,
      _newStartTime!.day,
      _newStartTime!.hour,
      _newStartTime!.minute,
    );

    final naiveEnd = DateTime(
      _newEndTime!.year,
      _newEndTime!.month,
      _newEndTime!.day,
      _newEndTime!.hour,
      _newEndTime!.minute,
    );

    // Convert to UTC first, then to teacher's timezone
    final utcStart = TimezoneUtils.convertToUtc(naiveStart, _selectedTimezone);
    final utcEnd = TimezoneUtils.convertToUtc(naiveEnd, _selectedTimezone);
    final teacherStart = TimezoneUtils.convertToTimezone(utcStart, teacherTz);
    final teacherEnd = TimezoneUtils.convertToTimezone(utcEnd, teacherTz);

    return Container(
      margin: const EdgeInsets.only(top: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFFF3F4F6),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFE5E7EB)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.swap_horiz, size: 16, color: Color(0xFF6B7280)),
              const SizedBox(width: 8),
              Text(
                AppLocalizations.of(context)!.previewInTeacherTimezone,
                style: GoogleFonts.inter(
                  fontSize: 11,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFF6B7280),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            '${DateFormat('MMM d, h:mm a').format(teacherStart)} - ${DateFormat('h:mm a').format(teacherEnd)}',
            style: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w500,
              color: const Color(0xFF374151),
            ),
          ),
          Text(
            '(${TimezoneUtils.getTimezoneAbbreviation(teacherTz)})',
            style: GoogleFonts.inter(
              fontSize: 11,
              color: const Color(0xFF64748B),
            ),
          ),
        ],
      ),
    );
  }
}
