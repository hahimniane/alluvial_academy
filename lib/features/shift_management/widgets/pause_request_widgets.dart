import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

import '../../../l10n/app_localizations.dart';
import '../services/pause_requests.dart';

/// The words for a pause reason. Anything the app does not know reads as
/// "Other".
String pauseReasonLabel(AppLocalizations l10n, String reason) {
  switch (PauseRequests.reasonOf(reason)) {
    case 'illness':
      return l10n.reasonIllness;
    case 'travel':
      return l10n.pauseReasonTravel;
    case 'power_internet':
      return l10n.pauseReasonPowerInternet;
    case 'personal':
      return l10n.reasonPersonal;
    default:
      return l10n.reasonOther;
  }
}

/// What the teacher's pause request did to the class they are looking at.
class PauseStatusPanel extends StatelessWidget {
  final PauseState state;
  final PauseRequest request;

  /// A withdrawal is on its way to the server.
  final bool busy;
  final VoidCallback? onWithdraw;

  const PauseStatusPanel({
    super.key,
    required this.state,
    required this.request,
    this.busy = false,
    this.onWithdraw,
  });

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    switch (state) {
      case PauseState.waiting:
        return _box(
          background: const Color(0xFFFFFBEB),
          border: const Color(0xFFFDE68A),
          child: Wrap(
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            spacing: 12,
            runSpacing: 4,
            children: [
              Text(
                l10n.pauseRequestWaiting,
                style: GoogleFonts.inter(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFF92400E),
                ),
              ),
              OutlinedButton(
                onPressed: busy ? null : onWithdraw,
                style: OutlinedButton.styleFrom(
                  foregroundColor: const Color(0xFF92400E),
                  side: const BorderSide(color: Color(0xFFFCD34D)),
                  visualDensity: VisualDensity.compact,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
                child: busy
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(
                        l10n.pauseWithdrawRequest,
                        style: GoogleFonts.inter(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
              ),
            ],
          ),
        );
      case PauseState.paused:
        return _box(
          background: const Color(0xFFF0FDF4),
          border: const Color(0xFFBBF7D0),
          child: Text(
            l10n.pauseClassPaused,
            style: GoogleFonts.inter(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: const Color(0xFF15803D),
            ),
          ),
        );
      case PauseState.declined:
        return _box(
          background: const Color(0xFFFEF2F2),
          border: const Color(0xFFFECACA),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                l10n.pauseRequestDeclined,
                style: GoogleFonts.inter(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFF991B1B),
                ),
              ),
              if (request.declineReason.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  request.declineReason,
                  style: GoogleFonts.inter(
                    fontSize: 13,
                    color: const Color(0xFFB91C1C),
                  ),
                ),
              ],
            ],
          ),
        );
      case PauseState.left:
        return const SizedBox.shrink();
    }
  }

  Widget _box({
    required Color background,
    required Color border,
    required Widget child,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: border),
      ),
      child: child,
    );
  }
}
