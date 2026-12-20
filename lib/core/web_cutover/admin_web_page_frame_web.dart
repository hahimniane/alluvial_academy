// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';

import 'embedded_page_view_web.dart';

import 'admin_web_screens.dart';

/// Embeds a Next.js admin page (`<path>?embed=1`) inside the Flutter web app's
/// content area, so admins keep their own Flutter sidebar and top bar. Same
/// origin, so the signed-in Firebase session carries over.
///
/// When [screens] is not empty the page may ask this frame (by `postMessage`)
/// to open one of them as its own full-screen route, the way the Flutter
/// screen pushed it, or to close the route it is shown in. See
/// [AdminWebScreens].
class AdminWebPageFrame extends StatefulWidget {
  /// The Next.js route, e.g. `/admin/decision-history/`.
  final String path;

  /// Extra query parameters for the page (besides `embed`).
  final Map<String, String> query;

  /// Screens the page may ask to open, by name.
  final Map<String, AdminWebScreenBuilder> screens;

  const AdminWebPageFrame({
    super.key,
    required this.path,
    this.query = const {},
    this.screens = const {},
  });

  @override
  State<AdminWebPageFrame> createState() => _AdminWebPageFrameState();
}

class _AdminWebPageFrameState extends State<AdminWebPageFrame> {
  late final String _viewType;
  StreamSubscription<html.MessageEvent>? _messages;

  bool get _bridged => widget.screens.isNotEmpty || widget.query.isNotEmpty;

  @override
  void initState() {
    super.initState();
    _viewType = 'admin-web-page-frame-${DateTime.now().microsecondsSinceEpoch}';
    final src = Uri(path: widget.path, queryParameters: {
      'embed': '1',
      ...widget.query,
      if (_bridged) 'frame': _viewType,
    }).toString();
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) {
      return html.IFrameElement()
        ..src = src
        ..style.border = '0'
        ..style.width = '100%'
        ..style.height = '100%';
    });
    if (_bridged) _messages = html.window.onMessage.listen(_onMessage);
  }

  void _onMessage(html.MessageEvent event) {
    if (!mounted || event.origin != html.window.location.origin) return;
    final message = AdminWebScreens.parse(event.data, _viewType);
    if (message == null) return;
    switch (message.type) {
      case 'open':
        final builder = widget.screens[message.screen];
        if (builder == null) return;
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (routeContext) => builder(routeContext, message.params),
          ),
        );
      case 'close':
        final navigator = Navigator.of(context);
        if (navigator.canPop()) navigator.pop();
    }
  }

  @override
  void dispose() {
    _messages?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return EmbeddedPageView(viewType: _viewType);
  }
}
