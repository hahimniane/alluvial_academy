import 'package:alluwalacademyadmin/core/web_cutover/admin_pane.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const shell = AdminPaneCommand.shellSource;

  test('reads the console\'s commands', () {
    final show = AdminPaneCommand.parse({'source': shell, 'type': 'show', 'screenIndex': 12});
    expect(show?.type, AdminPaneCommandType.show);
    expect(show?.screenIndex, 12);

    final audit = AdminPaneCommand.parse({
      'source': shell,
      'type': 'openTeacherAudit',
      'teacherId': 't1',
      'yearMonth': '2026-11',
      'token': 'k',
    });
    expect(audit?.type, AdminPaneCommandType.openTeacherAudit);
    expect(audit?.teacherId, 't1');
    expect(audit?.yearMonth, '2026-11');
    expect(audit?.token, 'k');

    expect(AdminPaneCommand.parse({'source': shell, 'type': 'openProfile', 'token': 'p'})?.token, 'p');
    expect(AdminPaneCommand.parse({'source': shell, 'type': 'openSettings'})?.type, AdminPaneCommandType.openSettings);
  });

  test('ignores anything else', () {
    expect(AdminPaneCommand.parse(null), isNull);
    expect(AdminPaneCommand.parse('show'), isNull);
    expect(AdminPaneCommand.parse({'source': 'other', 'type': 'show', 'screenIndex': 1}), isNull);
    expect(AdminPaneCommand.parse({'source': shell, 'type': 'show'}), isNull);
    expect(AdminPaneCommand.parse({'source': shell, 'type': 'openTeacherAudit'}), isNull);
    expect(AdminPaneCommand.parse({'source': shell, 'type': 'delete'}), isNull);
  });

  test('a native build is never a pane', () {
    expect(isAdminPane, isFalse);
  });
}
