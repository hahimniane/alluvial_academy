// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';

/// Embeds a Next.js admin page (`<path>?embed=1`) inside the Flutter web app's
/// content area, so admins keep their own Flutter sidebar and top bar. Same
/// origin, so the signed-in Firebase session carries over.
class AdminWebPageFrame extends StatefulWidget {
  /// The Next.js route, e.g. `/admin/decision-history/`.
  final String path;

  const AdminWebPageFrame({super.key, required this.path});

  @override
  State<AdminWebPageFrame> createState() => _AdminWebPageFrameState();
}

class _AdminWebPageFrameState extends State<AdminWebPageFrame> {
  late final String _viewType;

  @override
  void initState() {
    super.initState();
    _viewType = 'admin-web-page-frame-${DateTime.now().microsecondsSinceEpoch}';
    final src = Uri(path: widget.path, queryParameters: const {'embed': '1'})
        .toString();
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) {
      return html.IFrameElement()
        ..src = src
        ..style.border = '0'
        ..style.width = '100%'
        ..style.height = '100%';
    });
  }

  @override
  Widget build(BuildContext context) {
    return HtmlElementView(viewType: _viewType);
  }
}
