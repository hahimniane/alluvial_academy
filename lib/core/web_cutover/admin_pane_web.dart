// ignore_for_file: avoid_web_libraries_in_flutter, deprecated_member_use

import 'dart:html' as html;

import 'admin_pane.dart' show AdminPaneCommand;

/// Read once: the frame keeps its name for as long as it exists.
final bool isAdminPane = html.window.name == 'alluwal-admin-pane';

/// Messages from the console, same origin only.
Stream<Object?> get adminShellMessages => html.window.onMessage
    .where((event) => event.origin == html.window.location.origin)
    .map((event) => event.data);

/// Tells the console something happened: 'ready', or 'closed' when a screen it
/// opened on top was left.
void tellAdminShell(String type, {String token = ''}) {
  html.window.parent?.postMessage(
    {'source': AdminPaneCommand.paneSource, 'type': type, 'token': token},
    html.window.location.origin,
  );
}
