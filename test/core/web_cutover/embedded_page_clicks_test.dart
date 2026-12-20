import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// An iframe swallows the clicks meant for any menu or dialog drawn over it,
/// which is how Sign Out and Change Password stopped working. Every embedded
/// page must go through EmbeddedPageView, which steps aside while something is
/// open above it.
void main() {
  test('embedded pages never use HtmlElementView directly', () {
    final offenders = Directory('lib')
        .listSync(recursive: true)
        .whereType<File>()
        .where((f) => f.path.endsWith('.dart'))
        .where((f) => !f.path.endsWith('embedded_page_view_web.dart'))
        .where((f) => f.readAsStringSync().contains('HtmlElementView('))
        .map((f) => f.path)
        .toList();
    expect(offenders, isEmpty,
        reason: 'Use EmbeddedPageView, or menus over the page stop working.');
  });

  test('the dashboard reports its phone drawer to the embedded pages', () {
    final source =
        File('lib/features/dashboard/screens/dashboard.dart').readAsStringSync();
    expect(source, contains('onDrawerChanged: (open) => shellDrawerOpen.value'));
  });
}
