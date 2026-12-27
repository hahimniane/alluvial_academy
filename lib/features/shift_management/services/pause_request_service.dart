import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';

import 'pause_requests.dart';

/// Reads `class_pause_requests` and calls the two callables that change it.
/// The rules themselves live in [PauseRequests]; the server enforces them.
class PauseRequestService {
  PauseRequestService._();

  static const String collection = 'class_pause_requests';

  static CollectionReference<Map<String, dynamic>> get _requests =>
      FirebaseFirestore.instance.collection(collection);

  /// A teacher's own requests, newest first.
  ///
  /// The teacher filter is what lets the query pass the rules, which only
  /// show a teacher their own requests.
  static Future<List<PauseRequest>> loadMine(String uid) async {
    final snap = await _requests.where('teacher_id', isEqualTo: uid).get();
    return _newestFirst(snap);
  }

  /// [loadMine], kept up to date.
  static Stream<List<PauseRequest>> watchMine(String uid) => _requests
      .where('teacher_id', isEqualTo: uid)
      .snapshots()
      .map(_newestFirst);

  /// For admins: the requests still waiting, earliest class first, and the
  /// approved ones, newest first.
  static Future<PauseReviewQueue> loadForReview() async {
    final results = await Future.wait([
      _requests.where('status', isEqualTo: 'pending').get(),
      _requests.where('status', isEqualTo: 'approved').get(),
    ]);
    int firstStart(PauseRequest request) => request.classes.isEmpty
        ? 0
        : request.classes.first.start?.millisecondsSinceEpoch ?? 0;
    final pending = _parse(results[0])
      ..sort((a, b) => firstStart(a).compareTo(firstStart(b)));
    return PauseReviewQueue(
      pending: pending,
      approved: _newestFirst(results[1]),
    );
  }

  /// Asks an admin to pause these classes. The server checks each one is the
  /// caller's and still ahead. Returns the new request's id.
  static Future<String> request({
    required List<String> shiftIds,
    required String reasonCategory,
    required String notes,
  }) async {
    final result = await FirebaseFunctions.instance
        .httpsCallable('requestClassPause')
        .call(<String, dynamic>{
      'shiftIds': shiftIds,
      'reasonCategory': reasonCategory,
      'notes': notes,
    });
    final data = result.data;
    return data is Map ? (data['requestId'] ?? '').toString() : '';
  }

  /// approve / decline / resume are admin-only; withdraw is for the teacher
  /// who asked.
  static Future<PauseReviewResult> review({
    required String requestId,
    required PauseDecision decision,
    String reason = '',
  }) async {
    final result = await FirebaseFunctions.instance
        .httpsCallable('reviewClassPauseRequest')
        .call(<String, dynamic>{
      'requestId': requestId,
      'decision': decision.name,
      if (decision == PauseDecision.decline) 'reason': reason,
    });
    return PauseReviewResult.fromCallable(result.data);
  }

  /// The server's own sentence for a refused call, when it sent one.
  static String? serverMessage(Object error) {
    if (error is FirebaseFunctionsException) {
      final message = error.message?.trim() ?? '';
      // A failure the handler did not word arrives as its bare status, such
      // as INTERNAL or NOT_FOUND.
      final bare = message.toLowerCase().replaceAll('_', '-') ==
          error.code.toLowerCase().replaceAll('_', '-');
      if (message.isNotEmpty && !bare) return message;
    }
    return null;
  }

  static List<PauseRequest> _parse(QuerySnapshot<Map<String, dynamic>> snap) =>
      snap.docs.map((doc) => PauseRequests.parse(doc.id, doc.data())).toList();

  static List<PauseRequest> _newestFirst(
    QuerySnapshot<Map<String, dynamic>> snap,
  ) {
    int created(PauseRequest request) =>
        request.createdAt?.millisecondsSinceEpoch ?? 0;
    return _parse(snap)..sort((a, b) => created(b).compareTo(created(a)));
  }
}

enum PauseDecision { approve, decline, resume, withdraw }

class PauseReviewQueue {
  final List<PauseRequest> pending;
  final List<PauseRequest> approved;

  const PauseReviewQueue({required this.pending, required this.approved});
}

class PauseReviewResult {
  final List<String> pausedShiftIds;

  /// How many classes an approval left as they were.
  final int skipped;
  final List<String> resumedShiftIds;

  const PauseReviewResult({
    this.pausedShiftIds = const [],
    this.skipped = 0,
    this.resumedShiftIds = const [],
  });

  factory PauseReviewResult.fromCallable(dynamic data) {
    if (data is! Map) return const PauseReviewResult();
    List<String> ids(dynamic value) =>
        [if (value is List) ...value.whereType<String>()];
    final skipped = data['skipped'];
    return PauseReviewResult(
      pausedShiftIds: ids(data['pausedShiftIds']),
      skipped: skipped is List ? skipped.length : 0,
      resumedShiftIds: ids(data['resumedShiftIds']),
    );
  }
}
