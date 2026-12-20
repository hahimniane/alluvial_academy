// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:async';
import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:alluwalacademyadmin/core/web_cutover/embedded_page_view_web.dart';

/// Embeds the Next.js Forms page (`/admin/form-builder/?embed=1`) inside the
/// Flutter web app. Same origin, so the signed-in Firebase session carries
/// over.
///
/// The list view sits in the dashboard's content area. "Create Form" asks this
/// frame (by `postMessage`) to open the builder as its own full-screen route,
/// as the Flutter screen did; the builder asks to be closed when it is done,
/// optionally with a message to show.
class AdminFormsBuilderWebFrame extends StatefulWidget {
  /// 'list' (the Forms page) or 'create' (the Create Form builder).
  final String view;

  const AdminFormsBuilderWebFrame({super.key, this.view = 'list'});

  @override
  State<AdminFormsBuilderWebFrame> createState() =>
      _AdminFormsBuilderWebFrameState();
}

class _AdminFormsBuilderWebFrameState extends State<AdminFormsBuilderWebFrame> {
  late final String _viewType;
  StreamSubscription<html.MessageEvent>? _messages;

  @override
  void initState() {
    super.initState();
    _viewType =
        'admin-forms-builder-frame-${DateTime.now().microsecondsSinceEpoch}';
    final query = <String, String>{
      'embed': '1',
      'frame': _viewType,
      if (widget.view != 'list') 'view': widget.view,
    };
    final src =
        Uri(path: '/admin/form-builder/', queryParameters: query).toString();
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
    final data = event.data;
    if (data is! Map) return;
    if (data['source'] != 'alluwal-admin-forms' || data['frame'] != _viewType) {
      return;
    }
    switch (data['type']) {
      case 'openCreateForm':
        Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => const Scaffold(
              body: AdminFormsBuilderWebFrame(view: 'create'),
            ),
          ),
        );
      case 'close':
        final messenger = ScaffoldMessenger.maybeOf(context);
        final navigator = Navigator.of(context);
        if (navigator.canPop()) navigator.pop();
        final text = data['toast']?.toString() ?? '';
        if (text.isNotEmpty && messenger != null) {
          messenger.showSnackBar(
            SnackBar(
              content: Text(text),
              backgroundColor: Colors.green,
            ),
          );
        }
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
