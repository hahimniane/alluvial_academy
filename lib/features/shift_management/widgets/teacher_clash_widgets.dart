import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../../core/utils/app_logger.dart';
import '../../../l10n/app_localizations.dart';
import '../models/teaching_shift.dart';
import '../services/shift_service.dart';

/// Looks up the signed-in teacher's class that overlaps a time window.
typedef TeacherClashLookup = Future<TeachingShift?> Function(
    DateTime start, DateTime end);

/// The reason to show when a claim is refused because the teacher already has a
/// class then, or null when the refusal is about something else.
String? claimClashRefusalMessage(Object error) {
  if (error is ShiftGuardrailException) return error.message;
  if (error is FirebaseFunctionsException &&
      error.code == 'failed-precondition') {
    final message = (error.message ?? '').trim();
    if (message.startsWith('You already have')) return message;
  }
  return null;
}

class TeacherClashWarning extends StatelessWidget {
  final String message;

  const TeacherClashWarning({super.key, required this.message});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xFFFEF2F2),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xFFFECACA)),
      ),
      child: Row(
        children: [
          const Icon(Icons.error_outline, color: Color(0xFFDC2626), size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              message,
              style: GoogleFonts.inter(
                fontSize: 12,
                color: const Color(0xFF991B1B),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Confirmation before taking an offered class. Confirming stays disabled while
/// the teacher's own classes are checked, and for good if one of them overlaps.
/// A check that fails leaves the decision to the server.
class ClaimShiftConfirmDialog extends StatefulWidget {
  final TeachingShift shift;
  final TeacherClashLookup findClash;
  final String Function(DateTime) formatTime;
  final Widget? details;

  const ClaimShiftConfirmDialog({
    super.key,
    required this.shift,
    required this.findClash,
    required this.formatTime,
    this.details,
  });

  @override
  State<ClaimShiftConfirmDialog> createState() =>
      _ClaimShiftConfirmDialogState();
}

class _ClaimShiftConfirmDialogState extends State<ClaimShiftConfirmDialog> {
  bool _checking = true;
  TeachingShift? _clash;

  @override
  void initState() {
    super.initState();
    _check();
  }

  Future<void> _check() async {
    TeachingShift? clash;
    try {
      clash = await widget.findClash(
          widget.shift.shiftStart, widget.shift.shiftEnd);
    } catch (e) {
      AppLogger.error('Error checking for a clashing class: $e');
    }
    if (!mounted) return;
    setState(() {
      _clash = clash;
      _checking = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final clash = _clash;
    return AlertDialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      title: Row(
        children: [
          const Icon(Icons.add_task, color: Color(0xff10B981)),
          const SizedBox(width: 12),
          Text(
            l10n.claimShift,
            style: GoogleFonts.inter(fontSize: 20, fontWeight: FontWeight.w700),
          ),
        ],
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              l10n.confirmClaimShiftMessage,
              style: GoogleFonts.inter(fontSize: 16),
            ),
            if (widget.details != null) ...[
              const SizedBox(height: 16),
              widget.details!,
            ],
            if (clash != null) ...[
              const SizedBox(height: 12),
              TeacherClashWarning(
                message: l10n.teacherClashCannotClaim(
                  clash.displayName,
                  widget.formatTime(clash.shiftStart),
                  widget.formatTime(clash.shiftEnd),
                ),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: Text(
            l10n.commonCancel,
            style: GoogleFonts.inter(
              color: const Color(0xff6B7280),
              fontWeight: FontWeight.w500,
            ),
          ),
        ),
        ElevatedButton(
          onPressed: _checking || clash != null
              ? null
              : () => Navigator.pop(context, true),
          style: ElevatedButton.styleFrom(
            backgroundColor: const Color(0xff10B981),
            foregroundColor: Colors.white,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
            ),
          ),
          child: Text(
            l10n.claimShift,
            style: GoogleFonts.inter(fontWeight: FontWeight.w600),
          ),
        ),
      ],
    );
  }
}
