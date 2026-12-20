// ignore_for_file: avoid_web_libraries_in_flutter

import 'dart:html' as html;
import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';

import 'embedded_page_cover.dart';

/// Shows an embedded web page (an iframe registered under [viewType]).
///
/// The browser gives every click inside an iframe's box to the iframe, even
/// when Flutter has drawn a menu or dialog over it, so those buttons look fine
/// and do nothing. This view stops the page taking clicks while anything is
/// open above it, and hands them back when it closes.
///
/// Always use this instead of `HtmlElementView`; a test enforces it.
class EmbeddedPageView extends StatefulWidget {
  final String viewType;

  const EmbeddedPageView({super.key, required this.viewType});

  @override
  State<EmbeddedPageView> createState() => _EmbeddedPageViewState();
}

class _EmbeddedPageViewState extends State<EmbeddedPageView> {
  int? _viewId;
  bool _routeOnTop = true;

  @override
  void initState() {
    super.initState();
    shellDrawerOpen.addListener(_apply);
  }

  @override
  void dispose() {
    shellDrawerOpen.removeListener(_apply);
    super.dispose();
  }

  void _apply() {
    final id = _viewId;
    if (id == null) return;
    final page = ui_web.platformViewRegistry.getViewById(id) as html.Element;
    final takesClicks = _routeOnTop && !shellDrawerOpen.value;
    page.style.pointerEvents = takesClicks ? '' : 'none';
  }

  @override
  Widget build(BuildContext context) {
    _routeOnTop = ModalRoute.isCurrentOf(context) ?? true;
    _apply();
    return HtmlElementView(
      viewType: widget.viewType,
      onPlatformViewCreated: (id) {
        _viewId = id;
        if (mounted) _apply();
      },
    );
  }
}
