/// This app running as a pane inside the Next.js admin console (/admin/).
///
/// The console draws the menu, the top bar and every ported screen itself. For
/// the few admin screens that are still Flutter it keeps one hidden frame with
/// this app in it (`<iframe name="alluwal-admin-pane" src="/app/">`) and tells
/// it which screen to show. Here the dashboard then draws that screen alone.
///
/// The frame is recognised by its name rather than by its address, so links
/// built from the address (guest class links) stay the plain `/app/` ones.
library;

export 'admin_pane_stub.dart'
    if (dart.library.html) 'admin_pane_web.dart';

/// What the console can ask of the pane.
enum AdminPaneCommandType { show, openTeacherAudit, openProfile, openSettings }

class AdminPaneCommand {
  static const String shellSource = 'alluwal-admin-shell';
  static const String paneSource = 'alluwal-admin-pane';

  final AdminPaneCommandType type;

  /// Dashboard screen index, for [AdminPaneCommandType.show].
  final int? screenIndex;
  final String? teacherId;
  final String? yearMonth;

  /// Sent back with 'closed', so the console knows which screen was left.
  final String token;

  const AdminPaneCommand(
    this.type, {
    this.screenIndex,
    this.teacherId,
    this.yearMonth,
    this.token = '',
  });

  /// Reads a message from the console; null for anything else.
  static AdminPaneCommand? parse(Object? raw) {
    if (raw is! Map || raw['source'] != shellSource) return null;
    final token = raw['token']?.toString() ?? '';
    switch (raw['type']) {
      case 'show':
        final index = raw['screenIndex'];
        if (index is! num) return null;
        return AdminPaneCommand(
          AdminPaneCommandType.show,
          screenIndex: index.toInt(),
        );
      case 'openTeacherAudit':
        final teacherId = raw['teacherId']?.toString() ?? '';
        if (teacherId.isEmpty) return null;
        final month = raw['yearMonth']?.toString() ?? '';
        return AdminPaneCommand(
          AdminPaneCommandType.openTeacherAudit,
          teacherId: teacherId,
          yearMonth: month.isEmpty ? null : month,
          token: token,
        );
      case 'openProfile':
        return AdminPaneCommand(AdminPaneCommandType.openProfile, token: token);
      case 'openSettings':
        return AdminPaneCommand(AdminPaneCommandType.openSettings, token: token);
    }
    return null;
  }
}
