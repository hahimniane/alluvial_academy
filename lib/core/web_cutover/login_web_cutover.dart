import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart' show kIsWeb, visibleForTesting;

import '../utils/app_logger.dart';

/// Whether the web sign-in has moved to the Next.js page `/login/`.
///
/// ```
/// settings/login_web_cutover
///   mode: 'off' | 'all'
/// ```
///
/// Read signed out (the rules let anyone read this one document). Fails
/// closed: anything but 'all', or a read error, keeps the Flutter sign-in.
/// The Next page reads the same document (`apps/web/src/lib/webLogin.ts`).
class LoginWebCutover {
  LoginWebCutover._();

  static const String docId = 'login_web_cutover';

  /// Query parameter the Next page adds when it sends someone here to sign in
  /// (its fallback, and the phone sign-in): the Flutter form stays.
  static const String stayParam = 'flutterLogin';

  @visibleForTesting
  static bool allows(Map<String, dynamic>? data) => data?['mode'] == 'all';

  /// True when this page was opened to use the Flutter sign-in on purpose.
  static bool stayRequested(Uri uri) => uri.queryParameters[stayParam] == '1';

  /// Where to send a signed-out visitor; a class link is carried along.
  static String webLoginPath({String? joinShiftId}) {
    final id = joinShiftId?.trim() ?? '';
    if (id.isEmpty) return '/login/';
    final next = '/app/?joinShift=${Uri.encodeQueryComponent(id)}';
    return '/login/?next=${Uri.encodeQueryComponent(next)}';
  }

  static Future<bool> shouldUseWebLogin() async {
    if (!kIsWeb) return false;
    try {
      final snap = await FirebaseFirestore.instance
          .collection('settings')
          .doc(docId)
          .get()
          .timeout(const Duration(seconds: 6));
      return allows(snap.data());
    } catch (e) {
      AppLogger.debug('LoginWebCutover: read failed, keeping Flutter sign-in: $e');
      return false;
    }
  }
}
