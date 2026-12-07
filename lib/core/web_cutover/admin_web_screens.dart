import 'package:flutter/widgets.dart';

/// Builds a Flutter route that an embedded Next.js admin page asked to open.
typedef AdminWebScreenBuilder = Widget Function(
  BuildContext context,
  Map<String, String> params,
);

/// One request from an embedded admin page to the frame around it.
class AdminWebScreenMessage {
  /// 'open' (push [screen] as a full-screen route) or 'close' (pop the route
  /// the frame is shown in).
  final String type;
  final String screen;
  final Map<String, String> params;

  const AdminWebScreenMessage(this.type, this.screen, this.params);
}

/// The message format between an embedded Next.js admin page and
/// `AdminWebPageFrame`: `{source: 'alluwal-admin-page', frame, type, screen,
/// params}`. Mirrors `apps/web/src/components/admin-embed/flutterBridge.ts`.
///
/// Some admin screens push another Flutter screen full screen (a separate
/// tool, or a detail view). The embedded page cannot do that itself, so it
/// asks the frame, which pushes the route exactly as the Flutter screen did.
class AdminWebScreens {
  AdminWebScreens._();

  static const String source = 'alluwal-admin-page';

  /// The request in [data] when it is for the frame named [frame], else null.
  static AdminWebScreenMessage? parse(Object? data, String frame) {
    if (data is! Map) return null;
    if (data['source'] != source || data['frame'] != frame) return null;
    final type = data['type'];
    if (type != 'open' && type != 'close') return null;
    final screen = data['screen']?.toString() ?? '';
    if (type == 'open' && screen.isEmpty) return null;
    final rawParams = data['params'];
    final params = <String, String>{};
    if (rawParams is Map) {
      rawParams.forEach((key, value) {
        if (key != null && value != null) {
          params[key.toString()] = value.toString();
        }
      });
    }
    return AdminWebScreenMessage(type as String, screen, params);
  }
}
