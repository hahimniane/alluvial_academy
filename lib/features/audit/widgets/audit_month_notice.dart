import 'package:alluwalacademyadmin/core/audit/audit_month.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';

import '../services/teacher_audit_service.dart';

/// "This month is still running..." with the day it opens.
String auditMonthNotOverText(AppLocalizations l10n, String yearMonth) =>
    l10n.auditMonthNotOver(DateFormat.yMMMMd(l10n.localeName)
        .format(AuditMonth.openingDay(yearMonth)));

/// Why a submission or an approval was not saved; null when it was.
String? auditSubmitProblem(
  AppLocalizations l10n,
  String yearMonth,
  AuditReviewOutcome outcome, {
  required String fallback,
  int pendingMakeups = 0,
}) {
  final change = outcome.change;
  switch (outcome.result) {
    case AuditSubmitResult.submitted:
      return null;
    case AuditSubmitResult.monthNotOver:
      return auditMonthNotOverText(l10n, yearMonth);
    case AuditSubmitResult.makeupsPending:
      return l10n.auditMakeupBlockedSubmitCoach(pendingMakeups);
    case AuditSubmitResult.refreshFailed:
      return l10n.auditRefreshFailed;
    case AuditSubmitResult.numbersChanged:
      if (change == null) return fallback;
      return l10n.auditNumbersChanged(
        change.oldHours.toStringAsFixed(2),
        change.oldPay.toStringAsFixed(2),
        change.newHours.toStringAsFixed(2),
        change.newPay.toStringAsFixed(2),
      );
    case AuditSubmitResult.failed:
      return fallback;
  }
}

/// Shown above a disabled submit button while the audit's month is running.
class AuditMonthNotice extends StatelessWidget {
  final String yearMonth;

  const AuditMonthNotice({super.key, required this.yearMonth});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xffFFF7ED),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: const Color(0xffFDBA74)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.schedule, size: 18, color: Color(0xffC2410C)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              auditMonthNotOverText(AppLocalizations.of(context)!, yearMonth),
              style: GoogleFonts.inter(
                  fontSize: 12, color: const Color(0xff9A3412)),
            ),
          ),
        ],
      ),
    );
  }
}
