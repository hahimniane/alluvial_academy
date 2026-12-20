// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:alluwalacademyadmin/core/web_cutover/embedded_page_view_web.dart';

import '../utils/admin_home_web_messages.dart';

/// Embeds the Next.js admin home (`/admin/home/?embed=1`) in the dashboard's
/// content area, so admins keep their own Flutter sidebar and top bar. Same
/// origin, so the signed-in Firebase session carries over.
///
/// The home's cards open other dashboard sections. The page asks this frame,
/// by `postMessage`, to switch the sidebar the way the Flutter cards'
/// `onNavigate` does; only same-origin messages from this frame naming a
/// known section are obeyed.
class AdminHomeWebFrame extends StatefulWidget {
  final void Function(int screenIndex)? onNavigate;

  const AdminHomeWebFrame({super.key, this.onNavigate});

  @override
  State<AdminHomeWebFrame> createState() => _AdminHomeWebFrameState();
}

class _AdminHomeWebFrameState extends State<AdminHomeWebFrame> {
  late final String _viewType;
  StreamSubscription<html.MessageEvent>? _messages;

  @override
  void initState() {
    super.initState();
    _viewType = 'admin-home-frame-${DateTime.now().microsecondsSinceEpoch}';
    final src = Uri(
      path: '/admin/home/',
      queryParameters: {'embed': '1', 'frame': _viewType},
    ).toString();
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (_) {
      return html.IFrameElement()
        ..src = src
        ..style.border = '0'
        ..style.width = '100%'
        ..style.height = '100%';
    });
    _messages = html.window.onMessage.listen(_onMessage);
  }

  void _onMessage(html.MessageEvent event) {
    if (!mounted || event.origin != html.window.location.origin) return;
    final index = AdminHomeWebMessages.navigationIndex(event.data, _viewType);
    if (index != null) widget.onNavigate?.call(index);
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
