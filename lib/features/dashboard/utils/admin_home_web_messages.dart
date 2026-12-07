/// Messages the Next.js admin home (`/admin/home/`, framed in dashboard case 0)
/// posts to the Flutter dashboard around it. Mirrors
/// apps/web/src/lib/adminHome.ts (navigateMessage).
class AdminHomeWebMessages {
  AdminHomeWebMessages._();

  static const String source = 'alluwal-admin-home';

  /// The dashboard sections the home cards open (the cards' `onNavigate`
  /// calls): Shifts, Time Clock, Timesheet Review, Tasks, Student and Teacher
  /// Applicants, All Submissions, Public Site CMS.
  static const Set<int> destinations = {3, 6, 7, 11, 16, 17, 24, 28};

  /// The screen index a message from the frame named [frame] asks to open, or
  /// null for anything else (another frame, another page, unknown sections).
  static int? navigationIndex(Object? data, String frame) {
    if (data is! Map) return null;
    if (data['source'] != source || data['frame'] != frame) return null;
    if (data['type'] != 'navigate') return null;
    final raw = data['screenIndex'];
    final index = raw is num ? raw.toInt() : int.tryParse('$raw');
    if (index == null || raw is num && raw != index) return null;
    return destinations.contains(index) ? index : null;
  }
}
