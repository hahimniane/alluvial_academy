import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:intl/intl.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:uuid/uuid.dart';
import 'package:alluwalacademyadmin/features/shift_management/models/teaching_shift.dart';
import 'package:alluwalacademyadmin/core/models/employee_model.dart';
import 'package:alluwalacademyadmin/features/shift_management/models/enhanced_recurrence.dart';
import 'package:alluwalacademyadmin/features/shift_management/services/wage_management_service.dart';
import 'package:alluwalacademyadmin/features/shift_management/enums/shift_enums.dart';
import 'package:alluwalacademyadmin/features/shift_management/services/shift_clash.dart';
import 'package:alluwalacademyadmin/core/utils/timezone_utils.dart';
import 'package:alluwalacademyadmin/core/utils/environment_utils.dart';
import 'package:alluwalacademyadmin/core/utils/performance_logger.dart';
import 'package:alluwalacademyadmin/core/utils/shift_session_aggregator.dart';

import 'package:alluwalacademyadmin/core/utils/app_logger.dart';

/// Other features reach the slot rule through the service they already use.
export 'shift_clash.dart' show findWeeklySlotClash;

class BulkShiftConflict {
  final String shiftId;
  final DateTime proposedStart;
  final DateTime proposedEnd;
  final String conflictingShiftId;
  final String conflictingShiftName;
  final DateTime conflictingStart;
  final DateTime conflictingEnd;

  const BulkShiftConflict({
    required this.shiftId,
    required this.proposedStart,
    required this.proposedEnd,
    required this.conflictingShiftId,
    required this.conflictingShiftName,
    required this.conflictingStart,
    required this.conflictingEnd,
  });
}

class ShiftFetchPage {
  final List<TeachingShift> shifts;
  final DocumentSnapshot? lastDocument;
  final bool hasMore;

  const ShiftFetchPage({
    required this.shifts,
    required this.lastDocument,
    required this.hasMore,
  });
}

class ShiftGuardrailException implements Exception {
  final String message;

  const ShiftGuardrailException(this.message);

  @override
  String toString() => message;
}

class ShiftService {
  /// Service responsible for managing teaching shifts, including creation,
  /// modification, deletion, and status updates (clock-in/out).
  /// It interacts with Firestore 'teaching_shifts' collection and Cloud Functions.
  static FirebaseFirestore get _firestore => FirebaseFirestore.instance;
  static final FirebaseAuth _auth = FirebaseAuth.instance;
  static FirebaseFunctions get _functions => FirebaseFunctions.instance;
  static const int zoomHubMaxClassDurationMinutes = 180;

  /// Gen2 HTTPS callables for this project are deployed in `us-central1`.
  static final FirebaseFunctions _functionsUsCentral1 =
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static String _formatDurationForGuardrail(int minutes) {
    if (minutes % 60 == 0) {
      final hours = minutes ~/ 60;
      return '$hours ${hours == 1 ? 'hour' : 'hours'}';
    }
    if (minutes > 60) {
      final hours = minutes ~/ 60;
      final remaining = minutes % 60;
      return '$hours hr $remaining min';
    }
    return '$minutes min';
  }

  static String? zoomHubShiftTimingGuardrailMessage({
    required DateTime shiftStart,
    required DateTime shiftEnd,
    required String adminTimezone,
    required ShiftCategory category,
    required VideoProvider videoProvider,
  }) {
    if (category != ShiftCategory.teaching ||
        videoProvider != VideoProvider.zoom) {
      return null;
    }

    if (!shiftEnd.isAfter(shiftStart)) {
      return 'Shift end time must be after start time.';
    }

    final durationMinutes = shiftEnd.difference(shiftStart).inMinutes;
    if (durationMinutes > zoomHubMaxClassDurationMinutes) {
      return 'This class is too long for Zoom routing (${_formatDurationForGuardrail(durationMinutes)}). Zoom classes must be ${_formatDurationForGuardrail(zoomHubMaxClassDurationMinutes)} or shorter. Split it into shorter classes before saving.';
    }

    return null;
  }

  static VideoProvider _videoProviderForShiftKind({
    required ShiftCategory category,
    required List<String> studentIds,
  }) {
    if (category == ShiftCategory.teaching && studentIds.isNotEmpty) {
      return VideoProvider.zoom;
    }
    return VideoProvider.realtimekit;
  }

  static void _throwIfZoomHubShiftTimingBlocked({
    required DateTime shiftStart,
    required DateTime shiftEnd,
    required String adminTimezone,
    required ShiftCategory category,
    required VideoProvider videoProvider,
  }) {
    final message = zoomHubShiftTimingGuardrailMessage(
      shiftStart: shiftStart,
      shiftEnd: shiftEnd,
      adminTimezone: adminTimezone,
      category: category,
      videoProvider: videoProvider,
    );
    if (message != null) throw ShiftGuardrailException(message);
  }

  static Future<void> recordZoomHubGuardrailAttempt({
    required String operation,
    required String source,
    required String message,
    required Map<String, dynamic> shiftAttempt,
    String guardrailReason = 'zoom_hub_shift_guardrail',
    String? existingShiftId,
  }) async {
    try {
      if (_auth.currentUser == null) return;

      final payload = <String, dynamic>{
        'operation': operation,
        'source': source,
        'message': message,
        'guardrailReason': guardrailReason,
        'existingShiftId': existingShiftId,
        'shiftAttempt': shiftAttempt,
      }..removeWhere((_, value) => value == null);

      final callable =
          _functionsUsCentral1.httpsCallable('recordZoomHubGuardrailAttempt');
      await callable.call(payload);
    } catch (e) {
      AppLogger.error(
          'ShiftService: Failed to record Zoom guardrail attempt: $e');
    }
  }

  static Map<String, dynamic> _zoomHubShiftAttemptFromShift({
    required TeachingShift shift,
    required String operation,
    required String source,
    String? existingShiftId,
  }) {
    return {
      'operation': operation,
      'source': source,
      'existingShiftId': existingShiftId,
      'teacherId': shift.teacherId,
      'teacherName': shift.teacherName,
      'studentIds': shift.studentIds,
      'studentNames': shift.studentNames,
      'shiftStartIso': shift.shiftStart.toUtc().toIso8601String(),
      'shiftEndIso': shift.shiftEnd.toUtc().toIso8601String(),
      'timezone': shift.adminTimezone,
      'adminTimezone': shift.adminTimezone,
      'category': shift.category.name,
      'videoProvider': shift.videoProvider.name,
      'subjectId': shift.subjectId,
      'subjectDisplayName': shift.subjectDisplayName,
      'subjectName': shift.subject.name,
      'customName': shift.customName,
      'notes': shift.notes,
    }..removeWhere((_, value) => value == null);
  }

  static Future<void> _throwIfZoomHubCapacityBlocked({
    required TeachingShift shift,
    required String operation,
    required String source,
    String? existingShiftId,
  }) async {
    if (shift.category != ShiftCategory.teaching ||
        shift.videoProvider != VideoProvider.zoom ||
        shift.studentIds.isEmpty) {
      return;
    }

    final payload = <String, dynamic>{
      'operation': operation,
      'source': source,
      'existingShiftId': existingShiftId,
      'shiftAttempt': _zoomHubShiftAttemptFromShift(
        shift: shift,
        operation: operation,
        source: source,
        existingShiftId: existingShiftId,
      ),
    }..removeWhere((_, value) => value == null);

    try {
      final callable =
          _functionsUsCentral1.httpsCallable('validateZoomShiftCapacity');
      await callable.call(payload);
    } on FirebaseFunctionsException catch (e) {
      final message = e.message?.trim().isNotEmpty == true
          ? e.message!.trim()
          : 'This Zoom class cannot be saved because it would break Zoom classroom routing.';
      throw ShiftGuardrailException(message);
    } catch (e) {
      AppLogger.error('ShiftService: Zoom capacity preflight failed: $e');
      throw const ShiftGuardrailException(
        'Unable to verify Zoom classroom capacity right now. Please try again before saving this Zoom class.',
      );
    }
  }

  /// Batch get actual payment amounts for shifts from their timesheet entries.
  static Future<Map<String, double>> getActualPaymentsForShifts(
      List<String> shiftIds) async {
    if (shiftIds.isEmpty) return {};

    final opId = PerformanceLogger.newOperationId(
        'ShiftService.getActualPaymentsForShifts');
    PerformanceLogger.startTimer(opId, metadata: {
      'shift_count': shiftIds.length,
    });

    try {
      final paymentMap = <String, double>{
        for (final shiftId in shiftIds) shiftId: 0.0,
      };

      final totalBatches = (shiftIds.length / 10).ceil();
      int totalEntriesFound = 0;
      int totalDocsProcessed = 0;
      int totalQueryMs = 0;
      int totalCalcMs = 0;

      for (int i = 0; i < shiftIds.length; i += 10) {
        final batch = shiftIds.skip(i).take(10).toList();
        final batchIndex = (i ~/ 10) + 1;

        final queryStopwatch = Stopwatch()..start();
        final snapshot = await _firestore
            .collection('timesheet_entries')
            .where('shift_id', whereIn: batch)
            .get();
        queryStopwatch.stop();
        totalQueryMs += queryStopwatch.elapsedMilliseconds;
        totalEntriesFound += snapshot.docs.length;

        final calcStopwatch = Stopwatch()..start();
        for (final doc in snapshot.docs) {
          final data = doc.data();
          final shiftId = data['shift_id'] as String?;
          if (shiftId == null || !paymentMap.containsKey(shiftId)) continue;

          final payment = (data['payment_amount'] as num?)?.toDouble() ??
              (data['total_pay'] as num?)?.toDouble() ??
              0.0;
          paymentMap[shiftId] = (paymentMap[shiftId] ?? 0.0) + payment;
          totalDocsProcessed++;
        }
        calcStopwatch.stop();
        totalCalcMs += calcStopwatch.elapsedMilliseconds;

        PerformanceLogger.checkpoint(opId, 'batch_$batchIndex', metadata: {
          'batch_index': batchIndex,
          'total_batches': totalBatches,
          'batch_size': batch.length,
          'query_time_ms': queryStopwatch.elapsedMilliseconds,
          'entries_found': snapshot.docs.length,
          'calc_time_ms': calcStopwatch.elapsedMilliseconds,
        });
      }

      final nonZeroPayments = paymentMap.values.where((v) => v != 0.0).length;
      PerformanceLogger.endTimer(opId, metadata: {
        'shift_count': shiftIds.length,
        'payment_map_size': paymentMap.length,
        'non_zero_payments': nonZeroPayments,
        'batches': totalBatches,
        'total_entries_found': totalEntriesFound,
        'total_docs_processed': totalDocsProcessed,
        'total_query_time_ms': totalQueryMs,
        'total_calc_time_ms': totalCalcMs,
      });

      return paymentMap;
    } catch (e) {
      AppLogger.error('Error batch getting payments for shifts: $e');
      PerformanceLogger.endTimer(opId, metadata: {
        'error': e.toString(),
        'shift_count': shiftIds.length,
      });
      return {for (final id in shiftIds) id: 0.0};
    }
  }

  /// Claims a published shift for the signed-in teacher.
  ///
  /// **Native:** uses the `claimShift` HTTPS callable (same logic as server).
  ///
  /// **Web:** Gen2 callables sit behind Cloud Run; browser preflight/invoker
  /// issues often surface as `[firebase_functions/internal]`. The same claim
  /// is allowed by Firestore rules (`canClaimShift` in `firestore.rules`), so
  /// web uses a client [Transaction] that mirrors the callable update.
  ///
  /// **Leadership duty:** always the callable, on web too. Only a leader may
  /// take a duty, and the server is what checks that.
  static Future<void> claimPublishedShift(
    String shiftId, {
    bool isLeadershipDuty = false,
  }) async {
    if (kIsWeb && !isLeadershipDuty) {
      await _claimPublishedShiftFirestoreWeb(shiftId);
      return;
    }
    final callable = _functions.httpsCallable('claimShift');
    await callable.call(<String, dynamic>{'shiftId': shiftId});
  }

  /// The upcoming classes of one recurring series that belong to [teacherId],
  /// from [from] up to [to]. Used to offer several days of a class at once.
  static Future<List<TeachingShift>> getUpcomingSeriesShifts({
    required String teacherId,
    required String templateId,
    required DateTime from,
    required DateTime to,
  }) async {
    final snapshot = await _shiftsCollection
        .where('teacher_id', isEqualTo: teacherId)
        .where('template_id', isEqualTo: templateId)
        .where('shift_start', isGreaterThanOrEqualTo: Timestamp.fromDate(from))
        .where('shift_start', isLessThan: Timestamp.fromDate(to))
        .get();
    final shifts = <TeachingShift>[];
    for (final doc in snapshot.docs) {
      try {
        shifts.add(TeachingShift.fromFirestore(doc));
      } catch (e) {
        AppLogger.error('Error parsing shift document ${doc.id}: $e');
      }
    }
    shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
    return shifts;
  }

  static Future<void> _claimPublishedShiftFirestoreWeb(String shiftId) async {
    final user = _auth.currentUser;
    if (user == null) {
      throw FirebaseException(
        plugin: 'shift_claim',
        code: 'unauthenticated',
        message: 'Not signed in',
      );
    }
    final uid = user.uid;
    final shiftRef = _shiftsCollection.doc(shiftId);
    final userRef = _firestore.collection('users').doc(uid);

    // Claiming moves this class onto my calendar, so it must pass the same
    // overlap rule as scheduling: refuse when I already have a class then.
    final claimSnap = await shiftRef.get();
    if (claimSnap.exists) {
      final claimShift = TeachingShift.fromFirestore(claimSnap);
      final conflict = await findTeacherClash(
        teacherId: uid,
        start: claimShift.shiftStart,
        end: claimShift.shiftEnd,
        excludeShiftId: shiftId,
      );
      if (conflict != null) {
        throw ShiftGuardrailException(
            'You already have "${conflict.displayName}" during this time, '
            "so you can't claim this shift");
      }
    }

    await _firestore.runTransaction((transaction) async {
      final shiftSnap = await transaction.get(shiftRef);
      if (!shiftSnap.exists) {
        throw FirebaseException(
          plugin: 'shift_claim',
          code: 'not-found',
          message: 'Shift not found',
        );
      }
      final sd = shiftSnap.data()! as Map<String, dynamic>;
      if (sd['is_published'] != true) {
        throw FirebaseException(
          plugin: 'shift_claim',
          code: 'failed-precondition',
          message: 'Shift is no longer available for claiming',
        );
      }
      final statusNorm = (sd['status'] ?? '').toString().toLowerCase();
      if (statusNorm != 'scheduled') {
        throw FirebaseException(
          plugin: 'shift_claim',
          code: 'failed-precondition',
          message: 'Shift is no longer available for claiming',
        );
      }
      if (sd['teacher_id'] == uid) {
        throw FirebaseException(
          plugin: 'shift_claim',
          code: 'already-exists',
          message: 'You are already the teacher for this shift',
        );
      }
      final userSnap = await transaction.get(userRef);
      if (!userSnap.exists) {
        throw FirebaseException(
          plugin: 'shift_claim',
          code: 'not-found',
          message: 'User profile not found',
        );
      }
      final ud = userSnap.data()! as Map<String, dynamic>;
      final fn = (ud['first_name'] ?? '').toString();
      final ln = (ud['last_name'] ?? '').toString();
      var teacherName = ('$fn $ln').trim();
      if (teacherName.isEmpty) {
        teacherName = 'Teacher';
      }

      transaction.update(shiftRef, {
        'teacher_id': uid,
        'teacher_name': teacherName,
        'is_published': false,
        'published_at': null,
        'published_by': null,
        'original_teacher_id': FieldValue.delete(),
        'original_teacher_name': FieldValue.delete(),
        'claimed_via_shift_trade': true,
        'shift_trade_claimed_at': FieldValue.serverTimestamp(),
        'last_modified': FieldValue.serverTimestamp(),
      });
    });
  }

  // Collection reference
  static CollectionReference get _shiftsCollection =>
      _firestore.collection('teaching_shifts');

  /// Fetch a single shift by ID.
  static Future<TeachingShift?> getShiftById(String shiftId) async {
    try {
      final doc = await _shiftsCollection.doc(shiftId).get();
      if (!doc.exists) return null;
      return TeachingShift.fromFirestore(doc);
    } catch (e) {
      AppLogger.error('ShiftService: Failed to load shift $shiftId: $e');
      return null;
    }
  }

  /// Check if a shift overlaps with any existing shift for the same teacher.
  ///
  /// This method prevents double-booking by:
  /// 1. Defining a search window (start of day to end of day + buffer).
  /// 2. Querying Firestore for shifts within that window.
  /// 3. Iterating through results to check for time overlaps.
  ///
  /// Returns `true` if a conflict exists, `false` otherwise.
  static Future<bool> hasConflictingShift({
    required String teacherId,
    required DateTime shiftStart,
    required DateTime shiftEnd,
    String? excludeShiftId, // For updates, exclude the current shift
  }) async {
    try {
      AppLogger.debug('ShiftService: Checking for overlapping shifts...');
      AppLogger.debug('  Teacher ID: $teacherId');
      AppLogger.debug('  New Shift: $shiftStart to $shiftEnd');

      // Normalize day boundaries in the same timezone context as the shift.
      // When shifts are stored in UTC we keep the boundaries in UTC as well.
      final isUtc = shiftStart.isUtc;
      final startOfDay = isUtc
          ? DateTime.utc(shiftStart.year, shiftStart.month, shiftStart.day)
          : DateTime(shiftStart.year, shiftStart.month, shiftStart.day);
      final endOfDay = isUtc
          ? DateTime.utc(shiftStart.year, shiftStart.month, shiftStart.day)
              .add(const Duration(days: 1))
          : startOfDay.add(const Duration(days: 1));

      // Expand the search window by one day on each side to safely capture
      // cross-midnight shifts (e.g. 11:30 PM - 1:00 AM).
      final rangeStart = startOfDay.subtract(const Duration(days: 1));
      final rangeEnd = endOfDay.add(const Duration(days: 1));

      AppLogger.debug('  Query window: $rangeStart → $rangeEnd');

      List<QueryDocumentSnapshot> docs;
      try {
        final snapshot = await _shiftsCollection
            .where('teacher_id', isEqualTo: teacherId)
            .where('shift_start',
                isGreaterThanOrEqualTo: Timestamp.fromDate(rangeStart))
            .where('shift_start', isLessThan: Timestamp.fromDate(rangeEnd))
            .get();
        docs = snapshot.docs;
      } on FirebaseException catch (firestoreError) {
        final missingIndex = firestoreError.code == 'failed-precondition' &&
            (firestoreError.message?.contains('index') ?? false);
        AppLogger.error(
            'ShiftService: Firestore query failed (${firestoreError.code}): ${firestoreError.message}');

        if (missingIndex) {
          // If the composite index (teacher_id + shift_start) is missing, fall
          // back to scanning all shifts for the teacher so the conflict check
          // still runs (at the cost of extra reads).
          AppLogger.debug(
              'ShiftService: Missing composite index for teacher_id + shift_start. Falling back to full teacher scan.');
          final fallbackSnapshot = await _shiftsCollection
              .where('teacher_id', isEqualTo: teacherId)
              .get();
          docs = fallbackSnapshot.docs;
        } else {
          rethrow;
        }
      }

      if (docs.isEmpty) {
        AppLogger.debug('ShiftService: ✅ No shifts found in query window');
        return false;
      }

      AppLogger.debug(
          'ShiftService: Found ${docs.length} potential existing shifts for overlap analysis');

      // Check each shift for overlap
      for (var doc in docs) {
        // Skip if this is the shift we're updating
        if (excludeShiftId != null && doc.id == excludeShiftId) {
          continue;
        }

        final existingShift = TeachingShift.fromFirestore(doc);

        // Check if shifts overlap
        // Two shifts overlap if:
        // - New shift starts before existing ends AND
        // - New shift ends after existing starts
        final overlaps = shiftStart.isBefore(existingShift.shiftEnd) &&
            shiftEnd.isAfter(existingShift.shiftStart);

        if (overlaps) {
          AppLogger.debug('ShiftService: ❌ OVERLAP DETECTED!');
          AppLogger.debug('  Existing shift: ${existingShift.displayName}');
          AppLogger.debug(
              '  Existing time: ${existingShift.shiftStart} to ${existingShift.shiftEnd}');
          AppLogger.debug('  New shift time: $shiftStart to $shiftEnd');
          AppLogger.error('  Status: ${existingShift.status.name}');
          return true;
        }
      }

      AppLogger.error('ShiftService: ✅ No overlapping shifts found');
      return false;
    } catch (e) {
      AppLogger.error('ShiftService: Error checking for conflicts: $e');
      // Propagate the error so shift creation is blocked until validation succeeds.
      rethrow;
    }
  }

  static Future<void> _scheduleShiftLifecycleTasks(TeachingShift shift,
      {bool cancel = false}) async {
    try {
      final callable = _functions.httpsCallable('scheduleShiftLifecycle');
      final payload = {
        'shiftId': shift.id,
        'teacherId': shift.teacherId,
        'shiftStart': shift.shiftStart.toUtc().toIso8601String(),
        'shiftEnd': shift.shiftEnd.toUtc().toIso8601String(),
        'status': shift.status.name,
        'cancel': cancel,
        'adminTimezone': shift.adminTimezone,
        'teacherTimezone': shift.teacherTimezone,
      };
      AppLogger.debug(
          'ShiftService: Scheduling lifecycle tasks for shift ${shift.id} (cancel=$cancel)');
      await callable.call(payload);
      AppLogger.debug('ShiftService: Lifecycle tasks scheduled successfully');
    } on FirebaseFunctionsException catch (e) {
      AppLogger.error(
          'ShiftService: Cloud Functions error while scheduling lifecycle tasks: ${e.code} ${e.message}');
      rethrow;
    } catch (e) {
      AppLogger.error(
          'ShiftService: Unexpected error while scheduling lifecycle tasks: $e');
      rethrow;
    }
  }

  static const Uuid _uuid = Uuid();

  static bool _sameStudentIds(List<String> a, List<String> b) {
    if (a.length != b.length) return false;
    final aSorted = List<String>.from(a)..sort();
    final bSorted = List<String>.from(b)..sort();
    for (int i = 0; i < aSorted.length; i++) {
      if (aSorted[i] != bSorted[i]) return false;
    }
    return true;
  }

  static IslamicSubject _mapSubjectNameToEnum(String subjectName) {
    switch (subjectName) {
      case 'quran_studies':
        return IslamicSubject.quranStudies;
      case 'hadith_studies':
        return IslamicSubject.hadithStudies;
      case 'fiqh':
        return IslamicSubject.fiqh;
      case 'arabic_language':
        return IslamicSubject.arabicLanguage;
      case 'islamic_history':
        return IslamicSubject.islamicHistory;
      case 'aqeedah':
        return IslamicSubject.aqeedah;
      case 'tafseer':
        return IslamicSubject.tafseer;
      case 'seerah':
        return IslamicSubject.seerah;
      default:
        return IslamicSubject.quranStudies;
    }
  }

  static DateTime? _asDateTime(dynamic value) {
    if (value == null) return null;
    if (value is DateTime) return value;
    if (value is Timestamp) return value.toDate();
    if (value is String) return DateTime.tryParse(value);
    return null;
  }

  static ShiftStatus? _asShiftStatus(dynamic value) {
    if (value == null) return null;
    if (value is ShiftStatus) return value;
    if (value is String) {
      return ShiftStatus.values.firstWhere(
        (s) => s.name == value,
        orElse: () => ShiftStatus.scheduled,
      );
    }
    return null;
  }

  static TimeOfDay? _asTimeOfDay(dynamic value) {
    if (value == null) return null;
    if (value is TimeOfDay) return value;
    if (value is Map) {
      final hour = value['hour'];
      final minute = value['minute'];
      if (hour is int && minute is int) {
        return TimeOfDay(hour: hour, minute: minute);
      }
    }
    return null;
  }

  static Future<List<TeachingShift>> _fetchShiftsByIds(
    List<String> shiftIds,
  ) async {
    final ids = shiftIds.toSet().toList();
    if (ids.isEmpty) return [];

    const chunkSize = 10;
    final results = <TeachingShift>[];
    for (int i = 0; i < ids.length; i += chunkSize) {
      final chunk = ids.sublist(i, (i + chunkSize).clamp(0, ids.length));
      final snapshot = await _shiftsCollection
          .where(FieldPath.documentId, whereIn: chunk)
          .get();
      for (final doc in snapshot.docs) {
        try {
          results.add(TeachingShift.fromFirestore(doc));
        } catch (e) {
          AppLogger.error('ShiftService: Error parsing shift ${doc.id}: $e');
        }
      }
    }

    final byId = {for (final s in results) s.id: s};
    return ids.map((id) => byId[id]).whereType<TeachingShift>().toList();
  }

  /// Finds or creates a recurrence series ID for shifts that belong to the same
  /// recurring series.
  ///
  /// Matching rules (best-effort):
  /// - Same teacher
  /// - Same exact student list
  /// - Same subject (subjectId when available; otherwise legacy subject enum)
  /// - Same start time pattern (hour:minute) in the shift's admin timezone
  /// - createdAt within +/- 1 hour
  static Future<String?> findRecurringSeriesId(TeachingShift shift) async {
    final existing = shift.recurrenceSeriesId;
    if (existing != null && existing.trim().isNotEmpty) return existing;

    final isRecurring = shift.recurrence != RecurrencePattern.none ||
        shift.enhancedRecurrence.type != EnhancedRecurrenceType.none;
    if (!isRecurring) return null;

    final windowStart = shift.createdAt.subtract(const Duration(hours: 1));
    final windowEnd = shift.createdAt.add(const Duration(hours: 1));

    final localStart =
        TimezoneUtils.convertToTimezone(shift.shiftStart, shift.adminTimezone);
    final expectedStartMinutes = localStart.hour * 60 + localStart.minute;

    List<TeachingShift> candidates = [];
    try {
      Query query = _shiftsCollection
          .where('teacher_id', isEqualTo: shift.teacherId)
          .where('created_at',
              isGreaterThanOrEqualTo: Timestamp.fromDate(windowStart))
          .where('created_at',
              isLessThanOrEqualTo: Timestamp.fromDate(windowEnd));

      if (shift.subjectId != null) {
        query = query.where('subject_id', isEqualTo: shift.subjectId);
      } else {
        query = query.where('subject', isEqualTo: shift.subject.name);
      }

      final snapshot = await query.get();
      candidates =
          snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      AppLogger.error(
          'ShiftService: Series lookup query failed (${firestoreError.code}): ${firestoreError.message}');

      if (missingIndex) {
        // Fall back to scanning all shifts for the teacher.
        final snapshot = await _shiftsCollection
            .where('teacher_id', isEqualTo: shift.teacherId)
            .get();
        candidates =
            snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
      } else {
        rethrow;
      }
    }

    final matches = candidates.where((candidate) {
      if (candidate.id == shift.id) return true;
      if (!_sameStudentIds(candidate.studentIds, shift.studentIds))
        return false;

      if (shift.subjectId != null) {
        if (candidate.subjectId != shift.subjectId) return false;
      } else {
        if (candidate.subject != shift.subject) return false;
      }

      if (candidate.createdAt.isBefore(windowStart) ||
          candidate.createdAt.isAfter(windowEnd)) {
        return false;
      }

      final candidateLocalStart = TimezoneUtils.convertToTimezone(
        candidate.shiftStart,
        shift.adminTimezone,
      );
      final candidateStartMinutes =
          candidateLocalStart.hour * 60 + candidateLocalStart.minute;
      return candidateStartMinutes == expectedStartMinutes;
    }).toList();

    if (matches.isEmpty) {
      final seriesId = _uuid.v4();
      await _shiftsCollection.doc(shift.id).update({
        'recurrence_series_id': seriesId,
        'series_created_at': Timestamp.fromDate(shift.createdAt),
        'last_modified': FieldValue.serverTimestamp(),
      });
      return seriesId;
    }

    final existingSeriesId = matches
        .map((s) => s.recurrenceSeriesId)
        .whereType<String>()
        .map((s) => s.trim())
        .firstWhere((s) => s.isNotEmpty, orElse: () => '');

    final seriesId =
        existingSeriesId.isNotEmpty ? existingSeriesId : _uuid.v4();
    final seriesCreatedAt = matches
        .map((s) => s.seriesCreatedAt ?? s.createdAt)
        .reduce((a, b) => a.isBefore(b) ? a : b);

    final batch = _firestore.batch();
    for (final s in matches) {
      batch.update(_shiftsCollection.doc(s.id), {
        'recurrence_series_id': seriesId,
        'series_created_at': Timestamp.fromDate(seriesCreatedAt),
        'last_modified': FieldValue.serverTimestamp(),
      });
    }
    await batch.commit();

    return seriesId;
  }

  static Future<List<TeachingShift>> getRecurringSeriesShifts(
    String seriesId,
  ) async {
    final snapshot = await _shiftsCollection
        .where('recurrence_series_id', isEqualTo: seriesId)
        .get();
    final shifts =
        snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
    shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
    return shifts;
  }

  static Future<({String seriesId, List<TeachingShift> shifts})?>
      getRecurringSeriesByShift(String shiftId) async {
    final snapshot = await _shiftsCollection.doc(shiftId).get();
    if (!snapshot.exists) return null;

    final shift = TeachingShift.fromFirestore(snapshot);
    final seriesId = await findRecurringSeriesId(shift);
    if (seriesId == null || seriesId.trim().isEmpty) return null;

    final seriesShifts = await getRecurringSeriesShifts(seriesId);
    return (seriesId: seriesId, shifts: seriesShifts);
  }

  /// Related shifts for delete-scope dialogs (this / this-and-future).
  /// Prefers recurrence series, then falls back to the same template_id.
  static Future<List<TeachingShift>> getRelatedShiftsForDelete(
    TeachingShift shift,
  ) async {
    final byId = <String, TeachingShift>{shift.id: shift};

    try {
      final series = await getRecurringSeriesByShift(shift.id);
      for (final s in series?.shifts ?? const <TeachingShift>[]) {
        byId[s.id] = s;
      }
    } catch (e) {
      AppLogger.warning('ShiftService: Series lookup for delete failed: $e');
    }

    final templateId = shift.templateId?.trim();
    if (templateId != null && templateId.isNotEmpty) {
      try {
        final snap = await _shiftsCollection
            .where('template_id', isEqualTo: templateId)
            .get();
        for (final doc in snap.docs) {
          byId[doc.id] = TeachingShift.fromFirestore(doc);
        }
      } catch (e) {
        AppLogger.warning(
            'ShiftService: Template lookup for delete failed: $e');
      }
    }

    final shifts = byId.values.toList()
      ..sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
    return shifts;
  }

  /// Best-effort backfill for recurrence series IDs on existing recurring shifts.
  ///
  /// This is intentionally conservative: it scans a limited number of shifts and
  /// groups them using [findRecurringSeriesId].
  static Future<int> migrateExistingRecurringShifts(
      {int maxShifts = 500}) async {
    int updated = 0;
    try {
      final snapshot = await _shiftsCollection.limit(maxShifts).get();
      for (final doc in snapshot.docs) {
        final shift = TeachingShift.fromFirestore(doc);
        if (shift.recurrenceSeriesId != null &&
            shift.recurrenceSeriesId!.trim().isNotEmpty) {
          continue;
        }
        final isRecurring = shift.recurrence != RecurrencePattern.none ||
            shift.enhancedRecurrence.type != EnhancedRecurrenceType.none;
        if (!isRecurring) continue;
        final seriesId = await findRecurringSeriesId(shift);
        if (seriesId != null && seriesId.trim().isNotEmpty) {
          updated++;
        }
      }
    } catch (e) {
      AppLogger.error('ShiftService: Error migrating recurring shifts: $e');
    }
    return updated;
  }

  static Future<List<TeachingShift>> getStudentShiftsByTimeRange(
    String studentId,
    TimeOfDay startTime,
    TimeOfDay endTime, {
    DateTime? fromDate,
    DateTime? toDate,
  }) async {
    final startMinutes = startTime.hour * 60 + startTime.minute;
    final endMinutes = endTime.hour * 60 + endTime.minute;
    final wrapsMidnight = endMinutes <= startMinutes;

    List<TeachingShift> shifts = [];
    try {
      Query query =
          _shiftsCollection.where('student_ids', arrayContains: studentId);
      if (fromDate != null) {
        query = query.where('shift_start',
            isGreaterThanOrEqualTo: Timestamp.fromDate(fromDate));
      }
      if (toDate != null) {
        query = query.where('shift_start',
            isLessThanOrEqualTo: Timestamp.fromDate(toDate));
      }
      final snapshot = await query.get();
      shifts =
          snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      if (!missingIndex) rethrow;
      final snapshot = await _shiftsCollection
          .where('student_ids', arrayContains: studentId)
          .get();
      shifts =
          snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
    }

    final filtered = shifts.where((shift) {
      if (fromDate != null && shift.shiftStart.isBefore(fromDate)) return false;
      if (toDate != null && shift.shiftStart.isAfter(toDate)) return false;

      final localStart = TimezoneUtils.convertToTimezone(
          shift.shiftStart, shift.adminTimezone);
      final minutes = localStart.hour * 60 + localStart.minute;
      if (!wrapsMidnight) {
        return minutes >= startMinutes && minutes <= endMinutes;
      }
      return minutes >= startMinutes || minutes <= endMinutes;
    }).toList();

    filtered.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
    return filtered;
  }

  static Future<List<TeachingShift>> findShiftsForBulkEdit({
    String? studentId,
    String? teacherId,
    String? subjectId,
    DateTime? startDate,
    DateTime? endDate,
    TimeOfDay? startTime,
    TimeOfDay? endTime,
    String? recurrenceSeriesId,
  }) async {
    List<TeachingShift> shifts = [];
    try {
      Query query = _shiftsCollection;
      if (teacherId != null) {
        query = query.where('teacher_id', isEqualTo: teacherId);
      }
      if (studentId != null) {
        query = query.where('student_ids', arrayContains: studentId);
      }
      if (subjectId != null) {
        query = query.where('subject_id', isEqualTo: subjectId);
      }
      if (recurrenceSeriesId != null) {
        query =
            query.where('recurrence_series_id', isEqualTo: recurrenceSeriesId);
      }
      if (startDate != null) {
        query = query.where('shift_start',
            isGreaterThanOrEqualTo: Timestamp.fromDate(startDate));
      }
      if (endDate != null) {
        query = query.where('shift_start',
            isLessThanOrEqualTo: Timestamp.fromDate(endDate));
      }
      final snapshot = await query.get();
      shifts =
          snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      if (!missingIndex) rethrow;

      // Fallback: scan all shifts and filter locally.
      final snapshot = await _shiftsCollection.get();
      shifts =
          snapshot.docs.map((d) => TeachingShift.fromFirestore(d)).toList();
    }

    final startMinutes =
        startTime != null ? startTime.hour * 60 + startTime.minute : null;
    final endMinutes =
        endTime != null ? endTime.hour * 60 + endTime.minute : null;
    final wrapsMidnight = startMinutes != null &&
        endMinutes != null &&
        endMinutes <= startMinutes;

    final filtered = shifts.where((shift) {
      if (teacherId != null && shift.teacherId != teacherId) return false;
      if (studentId != null && !shift.studentIds.contains(studentId))
        return false;
      if (subjectId != null && shift.subjectId != subjectId) return false;
      if (recurrenceSeriesId != null &&
          shift.recurrenceSeriesId != recurrenceSeriesId) {
        return false;
      }
      if (startDate != null && shift.shiftStart.isBefore(startDate))
        return false;
      if (endDate != null && shift.shiftStart.isAfter(endDate)) return false;

      if (startMinutes != null && endMinutes != null) {
        final localStart = TimezoneUtils.convertToTimezone(
            shift.shiftStart, shift.adminTimezone);
        final minutes = localStart.hour * 60 + localStart.minute;
        if (!wrapsMidnight) {
          if (minutes < startMinutes || minutes > endMinutes) return false;
        } else {
          if (minutes < startMinutes && minutes > endMinutes) return false;
        }
      }

      return true;
    }).toList();

    filtered.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
    return filtered;
  }

  static Future<List<BulkShiftConflict>> checkBulkUpdateConflicts(
    List<String> shiftIds,
    Map<String, dynamic> updates,
  ) async {
    final shifts = await _fetchShiftsByIds(shiftIds);
    if (shifts.isEmpty) return [];

    final conflicts = <BulkShiftConflict>[];
    final teacherIdOverride = updates['teacher_id'] ?? updates['teacherId'];
    final absoluteStart = _asDateTime(updates['shift_start']);
    final absoluteEnd = _asDateTime(updates['shift_end']);
    final newStartTime = _asTimeOfDay(updates['shift_start_time']);
    final newEndTime = _asTimeOfDay(updates['shift_end_time']);
    final timezoneId = updates['timezone']?.toString().trim();

    for (final shift in shifts) {
      final proposedTeacherId =
          (teacherIdOverride is String && teacherIdOverride.isNotEmpty)
              ? teacherIdOverride
              : shift.teacherId;

      DateTime proposedStart = shift.shiftStart;
      DateTime proposedEnd = shift.shiftEnd;

      if (absoluteStart != null) proposedStart = absoluteStart;
      if (absoluteEnd != null) proposedEnd = absoluteEnd;

      if (newStartTime != null && newEndTime != null) {
        final tz = (timezoneId != null && timezoneId.isNotEmpty)
            ? timezoneId
            : shift.adminTimezone;
        final localStart =
            TimezoneUtils.convertToTimezone(shift.shiftStart, tz);
        final naiveStart = DateTime(
          localStart.year,
          localStart.month,
          localStart.day,
          newStartTime.hour,
          newStartTime.minute,
        );
        var naiveEnd = DateTime(
          localStart.year,
          localStart.month,
          localStart.day,
          newEndTime.hour,
          newEndTime.minute,
        );
        if (naiveEnd.isBefore(naiveStart)) {
          naiveEnd = naiveEnd.add(const Duration(days: 1));
        }
        proposedStart = TimezoneUtils.convertToUtc(naiveStart, tz);
        proposedEnd = TimezoneUtils.convertToUtc(naiveEnd, tz);
      }

      final conflict = await _findFirstConflictingShift(
        teacherId: proposedTeacherId,
        shiftStart: proposedStart,
        shiftEnd: proposedEnd,
        excludeShiftId: shift.id,
      );
      if (conflict != null) {
        conflicts.add(
          BulkShiftConflict(
            shiftId: shift.id,
            proposedStart: proposedStart,
            proposedEnd: proposedEnd,
            conflictingShiftId: conflict.id,
            conflictingShiftName: conflict.displayName,
            conflictingStart: conflict.shiftStart,
            conflictingEnd: conflict.shiftEnd,
          ),
        );
      }
    }

    return conflicts;
  }

  static Future<void> bulkUpdateShifts(
    List<String> shiftIds,
    Map<String, dynamic> updates, {
    bool checkConflicts = true,
    bool updateSeriesTemplate = false,
  }) async {
    if (shiftIds.isEmpty) return;
    if (shiftIds.length > 100) {
      throw Exception('Bulk updates are limited to 100 shifts at a time.');
    }

    final shifts = await _fetchShiftsByIds(shiftIds);
    if (shifts.isEmpty) return;

    if (checkConflicts) {
      final conflicts = await checkBulkUpdateConflicts(shiftIds, updates);
      if (conflicts.isNotEmpty) {
        throw Exception(
            'Bulk update would cause ${conflicts.length} scheduling conflict(s).');
      }
    }

    final teacherIdOverride = updates['teacher_id'] ?? updates['teacherId'];
    final studentIdsOverride = updates['student_ids'] ?? updates['studentIds'];
    final subjectIdOverride = updates['subject_id'] ?? updates['subjectId'];
    final absoluteStart = _asDateTime(updates['shift_start']);
    final absoluteEnd = _asDateTime(updates['shift_end']);
    final statusOverride = _asShiftStatus(updates['status']);
    final startTimeOverride = _asTimeOfDay(updates['shift_start_time']);
    final endTimeOverride = _asTimeOfDay(updates['shift_end_time']);
    final timezoneId = updates['timezone']?.toString().trim();

    final shouldUpdateNotes = updates.containsKey('notes');
    final rawNotes = shouldUpdateNotes ? updates['notes'] : null;
    final notesOverride = rawNotes == null ? null : rawNotes.toString();

    final shouldUpdateCustomName =
        updates.containsKey('custom_name') || updates.containsKey('customName');
    final rawCustomName = updates.containsKey('custom_name')
        ? updates['custom_name']
        : (updates.containsKey('customName') ? updates['customName'] : null);
    final customNameOverride =
        rawCustomName == null ? null : rawCustomName.toString();

    String? teacherNameOverrideValue;
    String? teacherTimezoneOverrideValue;
    if (teacherIdOverride is String && teacherIdOverride.isNotEmpty) {
      final teacherDoc =
          await _firestore.collection('users').doc(teacherIdOverride).get();
      if (teacherDoc.exists) {
        final data = teacherDoc.data() as Map<String, dynamic>;
        teacherNameOverrideValue =
            '${data['first_name'] ?? ''} ${data['last_name'] ?? ''}'.trim();
        teacherTimezoneOverrideValue = (data['timezone'] ?? 'UTC').toString();
      }
    }

    List<String>? studentNamesOverrideValue;
    if (studentIdsOverride is List) {
      final ids = studentIdsOverride.map((e) => e.toString()).toList();
      final names = <String>[];
      for (final studentId in ids) {
        final doc = await _firestore.collection('users').doc(studentId).get();
        if (!doc.exists) continue;
        final data = doc.data() as Map<String, dynamic>;
        names.add(
            '${data['first_name'] ?? ''} ${data['last_name'] ?? ''}'.trim());
      }
      studentNamesOverrideValue = names;
    }

    IslamicSubject? subjectEnumOverride;
    String? subjectDisplayNameOverride;
    if (subjectIdOverride is String && subjectIdOverride.isNotEmpty) {
      final doc =
          await _firestore.collection('subjects').doc(subjectIdOverride).get();
      if (doc.exists) {
        final data = doc.data() as Map<String, dynamic>;
        final name = (data['name'] ?? '').toString();
        subjectEnumOverride = _mapSubjectNameToEnum(name);
        subjectDisplayNameOverride = (data['displayName'] ?? '').toString();
      }
    }

    final failures = <String>[];
    TeachingShift? templateSeed;
    for (final shift in shifts) {
      try {
        final updated = await _buildUpdatedShiftForBulkUpdate(
          shift,
          teacherIdOverride:
              teacherIdOverride is String ? teacherIdOverride : null,
          teacherNameOverride: teacherNameOverrideValue,
          teacherTimezoneOverride: teacherTimezoneOverrideValue,
          studentIdsOverride: studentIdsOverride is List
              ? studentIdsOverride.map((e) => e.toString()).toList()
              : null,
          studentNamesOverride: studentNamesOverrideValue,
          subjectIdOverride:
              subjectIdOverride is String ? subjectIdOverride : null,
          subjectEnumOverride: subjectEnumOverride,
          subjectDisplayNameOverride: subjectDisplayNameOverride,
          absoluteStart: absoluteStart,
          absoluteEnd: absoluteEnd,
          updateNotes: shouldUpdateNotes,
          notesOverride: notesOverride,
          updateCustomName: shouldUpdateCustomName,
          customNameOverride: customNameOverride,
          statusOverride: statusOverride,
          startTimeOverride: startTimeOverride,
          endTimeOverride: endTimeOverride,
          timezoneId: timezoneId,
        );

        await updateShift(
          updated,
          skipTemplateExclusion: updateSeriesTemplate,
        );
        templateSeed ??= updated;
      } catch (e) {
        failures.add('${shift.displayName} (${shift.id}): $e');
      }
    }

    if (failures.isNotEmpty) {
      throw Exception('Bulk update failed for ${failures.length} shift(s).');
    }

    if (updateSeriesTemplate &&
        EnvironmentUtils.isShiftTemplateEnabled &&
        templateSeed != null) {
      await _updateShiftTemplateFromShift(templateSeed);
    }
  }

  static Future<void> bulkDeleteShifts(List<String> shiftIds) async {
    await deleteMultipleShifts(shiftIds);
  }

  static Future<TeachingShift> _buildUpdatedShiftForBulkUpdate(
    TeachingShift shift, {
    String? teacherIdOverride,
    String? teacherNameOverride,
    String? teacherTimezoneOverride,
    List<String>? studentIdsOverride,
    List<String>? studentNamesOverride,
    String? subjectIdOverride,
    IslamicSubject? subjectEnumOverride,
    String? subjectDisplayNameOverride,
    DateTime? absoluteStart,
    DateTime? absoluteEnd,
    bool updateNotes = false,
    String? notesOverride,
    bool updateCustomName = false,
    String? customNameOverride,
    ShiftStatus? statusOverride,
    TimeOfDay? startTimeOverride,
    TimeOfDay? endTimeOverride,
    String? timezoneId,
  }) async {
    var next = shift;

    if (teacherIdOverride != null && teacherIdOverride.isNotEmpty) {
      next = next.copyWith(
        teacherId: teacherIdOverride,
        teacherName: teacherNameOverride ?? next.teacherName,
        teacherTimezone: teacherTimezoneOverride ?? next.teacherTimezone,
      );
    }

    if (studentIdsOverride != null) {
      next = next.copyWith(
        studentIds: studentIdsOverride,
        studentNames: studentNamesOverride ?? next.studentNames,
      );
    }

    if (subjectIdOverride != null && subjectIdOverride.isNotEmpty) {
      next = next.copyWith(
        subjectId: subjectIdOverride,
        subject: subjectEnumOverride ?? next.subject,
        subjectDisplayName:
            subjectDisplayNameOverride ?? next.subjectDisplayName,
      );
    }

    if (updateNotes) {
      next = next.copyWith(notes: notesOverride);
    }

    if (updateCustomName) {
      next = next.copyWith(customName: customNameOverride);
    }

    if (statusOverride != null) {
      next = next.copyWith(status: statusOverride);
    }

    if (absoluteStart != null) {
      next = next.copyWith(shiftStart: absoluteStart);
    }
    if (absoluteEnd != null) {
      next = next.copyWith(shiftEnd: absoluteEnd);
    }

    if (startTimeOverride != null && endTimeOverride != null) {
      if (timezoneId != null && timezoneId.isNotEmpty) {
        next = next.copyWith(adminTimezone: timezoneId);
      }
      final tz = (timezoneId != null && timezoneId.isNotEmpty)
          ? timezoneId
          : next.adminTimezone;
      final localStart = TimezoneUtils.convertToTimezone(next.shiftStart, tz);
      final naiveStart = DateTime(
        localStart.year,
        localStart.month,
        localStart.day,
        startTimeOverride.hour,
        startTimeOverride.minute,
      );
      var naiveEnd = DateTime(
        localStart.year,
        localStart.month,
        localStart.day,
        endTimeOverride.hour,
        endTimeOverride.minute,
      );
      if (naiveEnd.isBefore(naiveStart)) {
        naiveEnd = naiveEnd.add(const Duration(days: 1));
      }
      final shiftStartUtc = TimezoneUtils.convertToUtc(naiveStart, tz);
      final shiftEndUtc = TimezoneUtils.convertToUtc(naiveEnd, tz);
      next = next.copyWith(shiftStart: shiftStartUtc, shiftEnd: shiftEndUtc);
    }

    // Regenerate auto name when participants/subject change and custom name is empty.
    if ((next.customName == null || next.customName!.trim().isEmpty) &&
        (teacherIdOverride != null ||
            studentIdsOverride != null ||
            subjectIdOverride != null)) {
      final autoName = TeachingShift.generateAutoName(
        teacherName: next.teacherName,
        subject: next.subject,
        studentNames: next.studentNames,
      );
      next = next.copyWith(autoGeneratedName: autoName);
    }

    return next;
  }

  /// Throw when placing [shift] on its teacher's schedule would overlap
  /// another shift. Runs on edits that change the teacher or the time —
  /// creation already blocks overlaps, but a reassignment or reschedule must
  /// re-validate against the (possibly different) teacher's calendar.
  static Future<void> _throwIfTeacherScheduleConflict(
      TeachingShift shift) async {
    final conflict = await _findFirstConflictingShift(
      teacherId: shift.teacherId,
      shiftStart: shift.shiftStart,
      shiftEnd: shift.shiftEnd,
      excludeShiftId: shift.id,
    );
    if (conflict == null) return;
    final fmt = DateFormat('EEE MMM d, h:mm a');
    throw ShiftGuardrailException(
        '${shift.teacherName} already has "${conflict.displayName}" '
        '${fmt.format(conflict.shiftStart.toLocal())} – '
        '${DateFormat('h:mm a').format(conflict.shiftEnd.toLocal())}. '
        'Pick a different teacher or time.');
  }

  static Future<TeachingShift?> _findFirstConflictingShift({
    required String teacherId,
    required DateTime shiftStart,
    required DateTime shiftEnd,
    String? excludeShiftId,
  }) async {
    // Reuse the same windowing logic as hasConflictingShift, but return the
    // first conflicting shift for diagnostics.
    final isUtc = shiftStart.isUtc;
    final startOfDay = isUtc
        ? DateTime.utc(shiftStart.year, shiftStart.month, shiftStart.day)
        : DateTime(shiftStart.year, shiftStart.month, shiftStart.day);
    final endOfDay = isUtc
        ? DateTime.utc(shiftStart.year, shiftStart.month, shiftStart.day)
            .add(const Duration(days: 1))
        : startOfDay.add(const Duration(days: 1));

    final rangeStart = startOfDay.subtract(const Duration(days: 1));
    final rangeEnd = endOfDay.add(const Duration(days: 1));

    List<QueryDocumentSnapshot> docs;
    try {
      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .where('shift_start',
              isGreaterThanOrEqualTo: Timestamp.fromDate(rangeStart))
          .where('shift_start', isLessThan: Timestamp.fromDate(rangeEnd))
          .get();
      docs = snapshot.docs;
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      if (!missingIndex) rethrow;
      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .get();
      docs = snapshot.docs;
    }

    for (final doc in docs) {
      if (excludeShiftId != null && doc.id == excludeShiftId) continue;
      final existingShift = TeachingShift.fromFirestore(doc);
      final overlaps = shiftStart.isBefore(existingShift.shiftEnd) &&
          shiftEnd.isAfter(existingShift.shiftStart);
      if (overlaps) return existingShift;
    }

    return null;
  }

  /// The teacher's own class that overlaps [start]–[end], for warning them
  /// before they pick that time. Unlike the admin checks, cancelled and deleted
  /// classes do not count, matching what the server refuses.
  static Future<TeachingShift?> findTeacherClash({
    required String teacherId,
    required DateTime start,
    required DateTime end,
    String? excludeShiftId,
  }) async {
    final startOfDay = start.isUtc
        ? DateTime.utc(start.year, start.month, start.day)
        : DateTime(start.year, start.month, start.day);
    final rangeStart = startOfDay.subtract(const Duration(days: 1));
    final rangeEnd = startOfDay.add(const Duration(days: 2));

    return findClashingShift(
      shifts: await getTeacherClasses(
          teacherId: teacherId, from: rangeStart, to: rangeEnd),
      start: start,
      end: end,
      excludeShiftId: excludeShiftId,
    );
  }

  /// The teacher's own classes starting from [from] up to (not including) [to].
  /// Deleted ones are left out; cancelled ones are not.
  static Future<List<TeachingShift>> getTeacherClasses({
    required String teacherId,
    required DateTime from,
    required DateTime to,
  }) async {
    List<QueryDocumentSnapshot> docs;
    try {
      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .where('shift_start',
              isGreaterThanOrEqualTo: Timestamp.fromDate(from))
          .where('shift_start', isLessThan: Timestamp.fromDate(to))
          .get();
      docs = snapshot.docs;
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      if (!missingIndex) rethrow;
      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .get();
      docs = snapshot.docs;
    }

    final shifts = <TeachingShift>[];
    for (final doc in docs) {
      final data = doc.data() as Map<String, dynamic>;
      // The model has no "deleted" status, so it is read off the document.
      if ('${data['status']}'.toLowerCase() == 'deleted') continue;
      try {
        shifts.add(TeachingShift.fromFirestore(doc));
      } catch (e) {
        AppLogger.error('Error parsing shift document ${doc.id}: $e');
      }
    }
    return shifts;
  }

  /// Create a new teaching shift.
  ///
  /// Steps:
  /// 1. Validates that the user is authenticated.
  /// 2. Checks for conflicting shifts using [hasConflictingShift].
  /// 3. Fetches teacher and student details (names, rates, etc.).
  /// 4. Generates an auto-name for the shift.
  /// 5. Creates the shift document in Firestore.
  /// 6. Schedules lifecycle tasks (e.g., auto-clock-out) via Cloud Functions.
  /// 7. Creates recurring shifts if a recurrence pattern is specified.
  static Future<String> createShift({
    required String teacherId,
    required List<String> studentIds,
    List<String>? studentNames,
    required DateTime shiftStart,
    required DateTime shiftEnd,
    required String adminTimezone,
    required IslamicSubject subject,
    String? subjectId,
    String? subjectDisplayName,
    String? customName,
    String? notes,
    RecurrencePattern recurrence = RecurrencePattern.none,
    EnhancedRecurrence? enhancedRecurrence,
    DateTime? recurrenceEndDate,
    Map<String, dynamic>? recurrenceSettings,
    DateTime? originalLocalStart,
    DateTime? originalLocalEnd,
    // NEW: Category and leader role
    ShiftCategory category = ShiftCategory.teaching,
    String? leaderRole,
    // NEW: Hourly rate - if provided, use it; otherwise use subject's defaultWage or teacher's wage
    double? hourlyRate,
    VideoProvider videoProvider = VideoProvider.zoom,
  }) async {
    try {
      final currentUser = _auth.currentUser;
      if (currentUser == null) throw Exception('User not authenticated');
      final creatorDocument =
          await _firestore.collection('users').doc(currentUser.uid).get();
      final creatorData = creatorDocument.data() ?? const <String, dynamic>{};
      final creatorFirstName =
          (creatorData['first_name'] ?? creatorData['firstName'] ?? '')
              .toString()
              .trim();
      final creatorLastName =
          (creatorData['last_name'] ?? creatorData['lastName'] ?? '')
              .toString()
              .trim();
      final creatorStoredName = (creatorData['display_name'] ??
              creatorData['displayName'] ??
              creatorData['full_name'] ??
              creatorData['fullName'] ??
              creatorData['name'] ??
              '')
          .toString()
          .trim();
      final creatorName = '$creatorFirstName $creatorLastName'.trim().isNotEmpty
          ? '$creatorFirstName $creatorLastName'.trim()
          : creatorStoredName.isNotEmpty
              ? creatorStoredName
              : (currentUser.displayName ?? '').trim();
      final creatorEmail = (creatorData['e-mail'] ??
              creatorData['email'] ??
              currentUser.email ??
              '')
          .toString()
          .trim();

      final normalizedAdminTimezone =
          TimezoneUtils.normalizeTimezone(adminTimezone, fallback: 'UTC');

      // Only treat `originalLocalStart/End` as "naive local times" when they are
      // actually local (non-UTC). If a caller accidentally passes UTC values here,
      // converting them again will shift the schedule (classic double-conversion bug).
      DateTime? safeOriginalLocalStart = originalLocalStart;
      DateTime? safeOriginalLocalEnd = originalLocalEnd;
      if (safeOriginalLocalStart != null && safeOriginalLocalStart.isUtc) {
        AppLogger.warning(
          'ShiftService.createShift: Ignoring originalLocalStart because it is UTC (likely already converted).',
        );
        safeOriginalLocalStart = null;
        safeOriginalLocalEnd = null;
      }
      if (safeOriginalLocalEnd != null && safeOriginalLocalEnd.isUtc) {
        AppLogger.warning(
          'ShiftService.createShift: Ignoring originalLocalEnd because it is UTC (likely already converted).',
        );
        safeOriginalLocalStart = null;
        safeOriginalLocalEnd = null;
      }

      // Safety net: always derive the stored UTC times from the original local
      // inputs (when available). This prevents timezone regressions where UI
      // accidentally passes local times through without conversion.
      var effectiveShiftStart = shiftStart;
      var effectiveShiftEnd = shiftEnd;
      if (safeOriginalLocalStart != null && safeOriginalLocalEnd != null) {
        final schedulingTimezone = normalizedAdminTimezone;
        final recalculatedStart = TimezoneUtils.convertToUtc(
            safeOriginalLocalStart, schedulingTimezone);
        final correctedOriginalEnd =
            safeOriginalLocalEnd.isBefore(safeOriginalLocalStart)
                ? safeOriginalLocalEnd.add(const Duration(days: 1))
                : safeOriginalLocalEnd;
        final recalculatedEnd = TimezoneUtils.convertToUtc(
            correctedOriginalEnd, schedulingTimezone);

        effectiveShiftStart = recalculatedStart;
        effectiveShiftEnd = recalculatedEnd;

        final startDeltaMinutes =
            effectiveShiftStart.difference(shiftStart).inMinutes;
        final endDeltaMinutes =
            effectiveShiftEnd.difference(shiftEnd).inMinutes;
        if (startDeltaMinutes != 0 || endDeltaMinutes != 0) {
          AppLogger.warning(
            'ShiftService.createShift: Overriding provided times using timezone conversion (tz=$schedulingTimezone, start_delta_min=$startDeltaMinutes, end_delta_min=$endDeltaMinutes)',
          );
        }
      }

      final effectiveVideoProvider = _videoProviderForShiftKind(
        category: category,
        studentIds: studentIds,
      );
      _throwIfZoomHubShiftTimingBlocked(
        shiftStart: effectiveShiftStart,
        shiftEnd: effectiveShiftEnd,
        adminTimezone: normalizedAdminTimezone,
        category: category,
        videoProvider: effectiveVideoProvider,
      );

      // Check for conflicting shifts at the exact same time
      final conflictingShift = await _findFirstConflictingShift(
        teacherId: teacherId,
        shiftStart: effectiveShiftStart,
        shiftEnd: effectiveShiftEnd,
      );

      if (conflictingShift != null) {
        final cs = conflictingShift.shiftStart.toLocal();
        final ce = conflictingShift.shiftEnd.toLocal();
        String fmtTime(DateTime dt) {
          final h = dt.hour % 12 == 0 ? 12 : dt.hour % 12;
          final m = dt.minute.toString().padLeft(2, '0');
          return '$h:$m ${dt.hour < 12 ? 'AM' : 'PM'}';
        }

        final dateStr =
            '${cs.year}-${cs.month.toString().padLeft(2, '0')}-${cs.day.toString().padLeft(2, '0')}';
        throw Exception(
            'Shift conflict on $dateStr: ${conflictingShift.teacherName} already has '
            '"${conflictingShift.displayName}" from ${fmtTime(cs)} to ${fmtTime(ce)}. '
            'Please choose a non-overlapping time.');
      }

      // Get teacher information
      final teacherDoc =
          await _firestore.collection('users').doc(teacherId).get();
      if (!teacherDoc.exists) throw Exception('Teacher not found');

      final teacherData = teacherDoc.data() as Map<String, dynamic>;
      final teacherName =
          '${teacherData['first_name']} ${teacherData['last_name']}';
      final teacherTimezone = teacherData['timezone'] ?? 'UTC';

      // Determine hourly rate. Teaching shifts may use subject default wages;
      // non-teaching/admin shifts must use the staff wage system.
      double effectiveHourlyRate;
      if (hourlyRate != null && hourlyRate > 0) {
        effectiveHourlyRate = hourlyRate;
      } else if (category == ShiftCategory.teaching && subjectId != null) {
        // Try to get subject's defaultWage
        try {
          final subjectDoc =
              await _firestore.collection('subjects').doc(subjectId).get();
          if (subjectDoc.exists) {
            final subjectData = subjectDoc.data();
            final subjectWage =
                (subjectData?['defaultWage'] as num?)?.toDouble();
            if (subjectWage != null && subjectWage > 0) {
              effectiveHourlyRate = subjectWage;
            } else {
              // Fall back to teacher's wage
              effectiveHourlyRate =
                  await WageManagementService.getEffectiveWageForUser(
                      teacherId);
            }
          } else {
            // Subject not found, use teacher's wage
            effectiveHourlyRate =
                await WageManagementService.getEffectiveWageForUser(teacherId);
          }
        } catch (e) {
          AppLogger.error('Error fetching subject wage: $e');
          // Fall back to teacher's wage
          effectiveHourlyRate =
              await WageManagementService.getEffectiveWageForUser(teacherId);
        }
      } else {
        // No subject ID, use teacher's wage
        effectiveHourlyRate =
            await WageManagementService.getEffectiveWageForUser(teacherId);
      }

      // Get student information
      final finalStudentNames = <String>[];
      if (studentNames != null && studentNames.isNotEmpty) {
        // Use provided student names if available
        finalStudentNames.addAll(studentNames);
      } else {
        // Fall back to querying the database for student names
        for (String studentId in studentIds) {
          final studentDoc =
              await _firestore.collection('users').doc(studentId).get();
          if (studentDoc.exists) {
            final studentData = studentDoc.data() as Map<String, dynamic>;
            finalStudentNames.add(
                '${studentData['first_name']} ${studentData['last_name']}');
          }
        }
      }

      // Generate auto name
      final autoGeneratedName = category == ShiftCategory.teaching
          ? TeachingShift.generateAutoName(
              teacherName: teacherName,
              subject: subject,
              studentNames: finalStudentNames,
            )
          : TeachingShift.generateLeaderAutoName(
              leaderName: teacherName,
              category: category,
              leaderRole: leaderRole,
            );

      final createdAt = DateTime.now();
      final effectiveRecurrence =
          enhancedRecurrence ?? const EnhancedRecurrence();
      final isRecurringSeries = recurrence != RecurrencePattern.none ||
          effectiveRecurrence.type != EnhancedRecurrenceType.none;
      final recurrenceSeriesId = isRecurringSeries ? _uuid.v4() : null;

      // Create shift document
      final shiftDoc = _shiftsCollection.doc();
      final shift = TeachingShift(
        id: shiftDoc.id,
        teacherId: teacherId,
        teacherName: teacherName,
        studentIds: studentIds,
        studentNames: finalStudentNames,
        shiftStart: effectiveShiftStart,
        shiftEnd: effectiveShiftEnd,
        adminTimezone: normalizedAdminTimezone,
        teacherTimezone: teacherTimezone,
        subject: subject,
        subjectId: subjectId,
        subjectDisplayName: subjectDisplayName,
        autoGeneratedName: autoGeneratedName,
        customName: customName,
        hourlyRate: effectiveHourlyRate,
        status: ShiftStatus.scheduled,
        createdByAdminId: currentUser.uid,
        createdByName: creatorName,
        createdByEmail: creatorEmail,
        createdAt: createdAt,
        recurrence: recurrence,
        recurrenceSeriesId: recurrenceSeriesId,
        seriesCreatedAt: isRecurringSeries ? createdAt : null,
        enhancedRecurrence: effectiveRecurrence,
        recurrenceEndDate: recurrenceEndDate,
        recurrenceSettings: recurrenceSettings,
        templateId:
            (EnvironmentUtils.isShiftTemplateEnabled && isRecurringSeries)
                ? shiftDoc.id
                : null,
        notes: notes,
        // NEW: Category and leader role
        category: category,
        leaderRole: leaderRole,
        videoProvider: effectiveVideoProvider,
        livekitRoomName: effectiveVideoProvider == VideoProvider.livekit
            ? 'shift_${shiftDoc.id}'
            : null,
      );

      // Validate that end time is after start time
      if (effectiveShiftEnd.isBefore(effectiveShiftStart)) {
        AppLogger.error(
            'Attempted to create shift with negative duration: Start $effectiveShiftStart, End $effectiveShiftEnd');
        throw Exception('Shift end time must be after start time');
      }

      await _throwIfZoomHubCapacityBlocked(
        shift: shift,
        operation: 'create_shift',
        source: 'shift_service_create_shift',
      );

      try {
        await shiftDoc.set(shift.toFirestore());
        await _scheduleShiftLifecycleTasks(shift);
      } catch (scheduleError) {
        // Roll back the created shift if scheduling fails so we don't leave
        // orphaned records without lifecycle automation.
        try {
          await shiftDoc.delete();
        } catch (cleanupError) {
          AppLogger.error(
              'ShiftService: Failed to delete shift after scheduling error: $cleanupError');
        }
        rethrow;
      }

      // Create recurring shifts if specified
      if (recurrence != RecurrencePattern.none ||
          effectiveRecurrence.type != EnhancedRecurrenceType.none) {
        // Use provided end date, or null for indefinite recurrence
        final DateTime? endDate =
            effectiveRecurrence.endDate ?? recurrenceEndDate;

        if (EnvironmentUtils.isShiftTemplateEnabled) {
          await _createShiftTemplate(
              shift, endDate, safeOriginalLocalStart, safeOriginalLocalEnd);
        } else {
          // Legacy path needs a concrete end date, default to 1 year
          final legacyEndDate =
              endDate ?? DateTime.now().add(const Duration(days: 365));
          await _createRecurringShifts(shift, legacyEndDate,
              safeOriginalLocalStart, safeOriginalLocalEnd);
        }
      }

      AppLogger.error('Shift created successfully: ${shift.displayName}');
      return shiftDoc.id;
    } catch (e) {
      if (e is ShiftGuardrailException) rethrow;
      AppLogger.error('Error creating shift: $e');
      throw Exception('Failed to create shift: $e');
    }
  }

  /// Create recurring shifts based on enhanced recurrence pattern.
  ///
  /// This handles generating future shift instances based on:
  /// - [EnhancedRecurrence]: Specific days of the week, end date, exclusions.
  /// - [RecurrencePattern]: Legacy simple patterns (daily, weekly, monthly).
  ///
  /// It checks for conflicts for each occurrence and skips if a conflict exists.
  static Future<void> _createRecurringShifts(
    TeachingShift baseShift,
    DateTime endDate,
    DateTime? originalLocalStart,
    DateTime? originalLocalEnd,
  ) async {
    try {
      final List<TeachingShift> recurringShifts = [];
      final enhancedRecurrence = baseShift.enhancedRecurrence;

      // Use enhanced recurrence if available, otherwise fall back to old pattern
      if (enhancedRecurrence.type != EnhancedRecurrenceType.none) {
        AppLogger.debug(
            'Creating recurring shifts for base shift: ${baseShift.shiftStart} to ${baseShift.shiftEnd}');
        AppLogger.debug(
            'Selected weekdays: ${enhancedRecurrence.selectedWeekdays.map((d) => d.name).join(', ')}');

        // Generate occurrences using enhanced recurrence
        // Convert base shift start to local timezone for date generation
        final localBaseStart = TimezoneUtils.convertToTimezone(
            baseShift.shiftStart, baseShift.adminTimezone);
        final occurrences = enhancedRecurrence.generateOccurrences(
          localBaseStart.add(
              const Duration(days: 1)), // Start from next day in local timezone
          100, // Max occurrences
          timezoneId: baseShift
              .adminTimezone, // Pass timezone for correct weekday calculation
        );

        AppLogger.debug('Generated ${occurrences.length} occurrence dates');

        for (final occurrence in occurrences) {
          if (occurrence.isAfter(endDate)) break;

          // Skip if date is excluded
          if (enhancedRecurrence.isDateExcluded(occurrence)) {
            continue;
          }

          // Get the admin timezone used for scheduling
          final adminTimezone = baseShift.adminTimezone;

          // Extract local time components from original local times
          // If originalLocalStart is provided, it's a naive DateTime in the admin timezone
          // If not, we need to convert the UTC baseShift times back to local time first
          DateTime localStartTime;
          DateTime localEndTime;

          // Check for per-day time slots first
          final weekdayValue = occurrence.weekday;
          final weekday = WeekDay.values.firstWhere(
            (d) => d.value == weekdayValue,
            orElse: () => WeekDay.monday,
          );
          final daySlot = enhancedRecurrence.getTimeSlotForDay(weekday);

          if (daySlot != null) {
            // Use per-day time slot
            localStartTime = DateTime(
              occurrence.year,
              occurrence.month,
              occurrence.day,
              daySlot.startHour,
              daySlot.startMinute,
            );
            localEndTime = DateTime(
              occurrence.year,
              occurrence.month,
              occurrence.day,
              daySlot.endHour,
              daySlot.endMinute,
            );
            AppLogger.debug(
                'Recurring shift (enhanced): Using per-day time slot for ${weekday.name} - Start: ${daySlot.startHour}:${daySlot.startMinute.toString().padLeft(2, '0')}, End: ${daySlot.endHour}:${daySlot.endMinute.toString().padLeft(2, '0')} ($adminTimezone)');
          } else if (originalLocalStart != null && originalLocalEnd != null) {
            // Use the provided local times (naive DateTime in admin timezone)
            localStartTime = originalLocalStart;
            localEndTime = originalLocalEnd;
            AppLogger.debug(
                'Recurring shift (enhanced): Using original local times - Start: ${localStartTime.hour}:${localStartTime.minute.toString().padLeft(2, '0')}, End: ${localEndTime.hour}:${localEndTime.minute.toString().padLeft(2, '0')} ($adminTimezone)');
          } else {
            // Fallback: convert UTC times back to local timezone
            localStartTime = TimezoneUtils.convertToTimezone(
                baseShift.shiftStart, adminTimezone);
            localEndTime = TimezoneUtils.convertToTimezone(
                baseShift.shiftEnd, adminTimezone);
            AppLogger.debug(
                'Recurring shift (enhanced): Converted UTC to local - Start: ${localStartTime.hour}:${localStartTime.minute.toString().padLeft(2, '0')}, End: ${localEndTime.hour}:${localEndTime.minute.toString().padLeft(2, '0')} ($adminTimezone)');
          }

          // Calculate duration from original times to ensure consistency
          // If original end is before start, it means it crosses midnight, so add a day to end
          DateTime effectiveOriginalEnd = localEndTime;
          if (localEndTime.isBefore(localStartTime)) {
            effectiveOriginalEnd = localEndTime.add(const Duration(days: 1));
          }
          final Duration shiftDuration =
              effectiveOriginalEnd.difference(localStartTime);

          // Create a naive DateTime for the new occurrence with the same local time
          // This represents the time in the admin timezone
          final naiveShiftStart = DateTime(
            occurrence.year,
            occurrence.month,
            occurrence.day,
            localStartTime.hour,
            localStartTime.minute,
            localStartTime.second,
            localStartTime.millisecond,
          );

          // Calculate end time by adding duration to start time
          // This correctly handles shifts that cross midnight (end time will be next day)
          final naiveShiftEnd = naiveShiftStart.add(shiftDuration);

          // Convert from admin timezone to UTC for storage
          final shiftStart =
              TimezoneUtils.convertToUtc(naiveShiftStart, adminTimezone);
          final shiftEnd =
              TimezoneUtils.convertToUtc(naiveShiftEnd, adminTimezone);

          // Check if a shift already exists at this exact time
          final hasConflict = await hasConflictingShift(
            teacherId: baseShift.teacherId,
            shiftStart: shiftStart,
            shiftEnd: shiftEnd,
          );

          if (hasConflict) {
            AppLogger.debug(
                'Skipping recurring shift - conflict detected at $shiftStart');
            continue; // Skip this occurrence
          }

          // Debug logging to track time preservation
          final localShiftStart =
              TimezoneUtils.convertToTimezone(shiftStart, adminTimezone);
          final localShiftEnd =
              TimezoneUtils.convertToTimezone(shiftEnd, adminTimezone);
          AppLogger.debug(
              'Creating recurring shift: ${occurrence.toString().substring(0, 10)} ${localShiftStart.hour}:${localShiftStart.minute.toString().padLeft(2, '0')} - ${localShiftEnd.hour}:${localShiftEnd.minute.toString().padLeft(2, '0')} ($adminTimezone)');

          // Create recurring shift
          final recurringShift = baseShift.copyWith(
            id: _shiftsCollection.doc().id,
            shiftStart: shiftStart,
            shiftEnd: shiftEnd,
            createdAt: DateTime.now(),
          );

          try {
            _throwIfZoomHubShiftTimingBlocked(
              shiftStart: recurringShift.shiftStart,
              shiftEnd: recurringShift.shiftEnd,
              adminTimezone: recurringShift.adminTimezone,
              category: recurringShift.category,
              videoProvider: recurringShift.videoProvider,
            );
          } on ShiftGuardrailException catch (e) {
            AppLogger.warning(
                'Skipping recurring shift blocked by Zoom routing guardrail: $e');
            continue;
          }

          recurringShifts.add(recurringShift);
        }
      } else {
        // Fall back to old recurrence pattern logic
        // Get the admin timezone used for scheduling
        final adminTimezone = baseShift.adminTimezone;

        // Extract local time components from original local times
        DateTime localStartTime;
        DateTime localEndTime;

        if (originalLocalStart != null && originalLocalEnd != null) {
          // Use the provided local times (naive DateTime in admin timezone)
          localStartTime = originalLocalStart;
          localEndTime = originalLocalEnd;
          AppLogger.debug(
              'Recurring shift (legacy): Using original local times - Start: ${localStartTime.hour}:${localStartTime.minute.toString().padLeft(2, '0')}, End: ${localEndTime.hour}:${localEndTime.minute.toString().padLeft(2, '0')} ($adminTimezone)');
        } else {
          // Fallback: convert UTC times back to local timezone
          localStartTime = TimezoneUtils.convertToTimezone(
              baseShift.shiftStart, adminTimezone);
          localEndTime = TimezoneUtils.convertToTimezone(
              baseShift.shiftEnd, adminTimezone);
          AppLogger.debug(
              'Recurring shift (legacy): Converted UTC to local - Start: ${localStartTime.hour}:${localStartTime.minute.toString().padLeft(2, '0')}, End: ${localEndTime.hour}:${localEndTime.minute.toString().padLeft(2, '0')} ($adminTimezone)');
        }

        // Convert baseShift.shiftStart to local timezone for date calculations
        final localBaseStart = TimezoneUtils.convertToTimezone(
            baseShift.shiftStart, adminTimezone);
        DateTime currentDate = localBaseStart;
        int maxRecurringShifts = 50;
        int createdCount = 0;

        while (currentDate.isBefore(endDate) &&
            createdCount < maxRecurringShifts) {
          DateTime nextDate;

          switch (baseShift.recurrence) {
            case RecurrencePattern.daily:
              nextDate = currentDate.add(const Duration(days: 1));
              break;
            case RecurrencePattern.weekly:
              nextDate = currentDate.add(const Duration(days: 7));
              break;
            case RecurrencePattern.monthly:
              // For monthly, increment month but keep the same day and time
              nextDate = DateTime(
                currentDate.year,
                currentDate.month + 1,
                currentDate.day,
                localStartTime.hour,
                localStartTime.minute,
              );
              break;
            default:
              return;
          }

          if (nextDate.isAfter(endDate)) break;

          // Calculate duration from original times to ensure consistency
          // Note: localStartTime and localEndTime are already defined before the loop
          // If original end is before start, it means it crosses midnight, so add a day to end
          DateTime effectiveOriginalEnd = localEndTime;
          if (localEndTime.isBefore(localStartTime)) {
            effectiveOriginalEnd = localEndTime.add(const Duration(days: 1));
          }
          final Duration shiftDuration =
              effectiveOriginalEnd.difference(localStartTime);

          // Create a naive DateTime for the new occurrence with the same local time
          // This represents the time in the admin timezone
          final naiveNextShiftStart = DateTime(
            nextDate.year,
            nextDate.month,
            nextDate.day,
            localStartTime.hour,
            localStartTime.minute,
            localStartTime.second,
            localStartTime.millisecond,
          );

          // Calculate end time by adding duration to start time
          // This correctly handles shifts that cross midnight (end time will be next day)
          final naiveNextShiftEnd = naiveNextShiftStart.add(shiftDuration);

          // Convert from admin timezone to UTC for storage
          final nextShiftStart =
              TimezoneUtils.convertToUtc(naiveNextShiftStart, adminTimezone);
          final nextShiftEnd =
              TimezoneUtils.convertToUtc(naiveNextShiftEnd, adminTimezone);

          // Check for conflicts before creating
          final hasConflict = await hasConflictingShift(
            teacherId: baseShift.teacherId,
            shiftStart: nextShiftStart,
            shiftEnd: nextShiftEnd,
          );

          if (!hasConflict) {
            final recurringShift = baseShift.copyWith(
              id: _shiftsCollection.doc().id,
              shiftStart: nextShiftStart,
              shiftEnd: nextShiftEnd,
              createdAt: DateTime.now(),
            );

            try {
              _throwIfZoomHubShiftTimingBlocked(
                shiftStart: recurringShift.shiftStart,
                shiftEnd: recurringShift.shiftEnd,
                adminTimezone: recurringShift.adminTimezone,
                category: recurringShift.category,
                videoProvider: recurringShift.videoProvider,
              );
            } on ShiftGuardrailException catch (e) {
              AppLogger.warning(
                  'Skipping recurring shift blocked by Zoom routing guardrail: $e');
              currentDate = nextDate;
              createdCount++;
              continue;
            }

            recurringShifts.add(recurringShift);
          } else {
            AppLogger.debug(
                'Skipping recurring shift - conflict detected at $nextShiftStart');
          }

          currentDate = nextDate;
          createdCount++;
        }
      }

      // Batch write all recurring shifts
      if (recurringShifts.isNotEmpty) {
        final batch = _firestore.batch();
        for (final shift in recurringShifts) {
          final docRef = _shiftsCollection.doc(shift.id);
          batch.set(docRef, shift.toFirestore());
        }
        await batch.commit();
        AppLogger.debug(
            'ShiftService: Scheduling lifecycle tasks for ${recurringShifts.length} recurring shifts');
        final schedulingFutures = recurringShifts
            .map((shift) => _scheduleShiftLifecycleTasks(shift))
            .toList();
        await Future.wait(schedulingFutures);
        AppLogger.error(
            'Created ${recurringShifts.length} recurring shifts using ${enhancedRecurrence.type != EnhancedRecurrenceType.none ? "enhanced" : "legacy"} recurrence');
      }
    } catch (e) {
      AppLogger.error('Error creating recurring shifts: $e');
    }
  }

  static String _formatTimeHHmm(DateTime dateTime) {
    return '${dateTime.hour.toString().padLeft(2, '0')}:${dateTime.minute.toString().padLeft(2, '0')}';
  }

  static String _formatDateYYYYMMDD(DateTime dateTime) {
    return '${dateTime.year.toString().padLeft(4, '0')}-${dateTime.month.toString().padLeft(2, '0')}-${dateTime.day.toString().padLeft(2, '0')}';
  }

  static Map<String, dynamic> _buildTemplateRecurrencePayload(
    TeachingShift baseShift,
    DateTime? resolvedEndDate,
  ) {
    final enhanced = baseShift.enhancedRecurrence;
    if (enhanced.type != EnhancedRecurrenceType.none) {
      final effectiveEndDate = enhanced.endDate ?? resolvedEndDate;
      return {
        'type': enhanced.type.name,
        // Dates are treated as calendar days in the admin timezone; keep them date-only
        // to avoid accidental day shifts from UTC conversion.
        // If no end date, omit it for indefinite recurrence.
        if (effectiveEndDate != null)
          'endDate': _formatDateYYYYMMDD(effectiveEndDate),
        'excludedDates':
            enhanced.excludedDates.map(_formatDateYYYYMMDD).toList(),
        'excludedWeekdays':
            enhanced.excludedWeekdays.map((d) => d.value).toList(),
        'selectedWeekdays':
            enhanced.selectedWeekdays.map((d) => d.value).toList(),
        'selectedMonthDays': enhanced.selectedMonthDays,
        'selectedMonths': enhanced.selectedMonths,
        // Per-day time slots for different times per day
        if (enhanced.useDifferentTimesPerDay &&
            enhanced.weekdayTimeSlots.isNotEmpty)
          'weekdayTimeSlots': enhanced.weekdayTimeSlots
              .map((slot) => slot.toFirestore())
              .toList(),
        'useDifferentTimesPerDay': enhanced.useDifferentTimesPerDay,
      };
    }

    final baseLocalStart = TimezoneUtils.convertToTimezone(
      baseShift.shiftStart,
      baseShift.adminTimezone,
    );

    switch (baseShift.recurrence) {
      case RecurrencePattern.daily:
        return {
          'type': EnhancedRecurrenceType.daily.name,
          if (resolvedEndDate != null)
            'endDate': _formatDateYYYYMMDD(resolvedEndDate),
          'excludedDates': <String>[],
          'excludedWeekdays': <int>[],
          'selectedWeekdays': <int>[],
          'selectedMonthDays': <int>[],
          'selectedMonths': <int>[],
        };
      case RecurrencePattern.weekly:
        return {
          'type': EnhancedRecurrenceType.weekly.name,
          if (resolvedEndDate != null)
            'endDate': _formatDateYYYYMMDD(resolvedEndDate),
          'excludedDates': <String>[],
          'excludedWeekdays': <int>[],
          'selectedWeekdays': <int>[baseLocalStart.weekday],
          'selectedMonthDays': <int>[],
          'selectedMonths': <int>[],
        };
      case RecurrencePattern.monthly:
        return {
          'type': EnhancedRecurrenceType.monthly.name,
          if (resolvedEndDate != null)
            'endDate': _formatDateYYYYMMDD(resolvedEndDate),
          'excludedDates': <String>[],
          'excludedWeekdays': <int>[],
          'selectedWeekdays': <int>[],
          'selectedMonthDays': <int>[baseLocalStart.day],
          'selectedMonths': <int>[],
        };
      case RecurrencePattern.none:
        return {
          'type': EnhancedRecurrenceType.none.name,
          'excludedDates': <String>[],
          'excludedWeekdays': <int>[],
          'selectedWeekdays': <int>[],
          'selectedMonthDays': <int>[],
          'selectedMonths': <int>[],
        };
    }
  }

  static Future<void> _createShiftTemplate(
    TeachingShift baseShift,
    DateTime? resolvedEndDate,
    DateTime? originalLocalStart,
    DateTime? originalLocalEnd,
  ) async {
    try {
      final adminTimezone = baseShift.adminTimezone;

      DateTime localStartTime;
      DateTime localEndTime;

      if (originalLocalStart != null && originalLocalEnd != null) {
        localStartTime = originalLocalStart;
        localEndTime = originalLocalEnd;
      } else {
        localStartTime = TimezoneUtils.convertToTimezone(
            baseShift.shiftStart, adminTimezone);
        localEndTime =
            TimezoneUtils.convertToTimezone(baseShift.shiftEnd, adminTimezone);
      }

      final effectiveOriginalEnd = localEndTime.isBefore(localStartTime)
          ? localEndTime.add(const Duration(days: 1))
          : localEndTime;
      final durationMinutes =
          effectiveOriginalEnd.difference(localStartTime).inMinutes;

      final startTime = _formatTimeHHmm(localStartTime);
      final endTime = _formatTimeHHmm(localEndTime);

      final payload = <String, dynamic>{
        'teacher_id': baseShift.teacherId,
        'teacher_name': baseShift.teacherName,
        'student_ids': baseShift.studentIds,
        'student_names': baseShift.studentNames,
        'start_time': startTime,
        'end_time': endTime,
        'duration_minutes': durationMinutes,
        'admin_timezone': baseShift.adminTimezone,
        'teacher_timezone': baseShift.teacherTimezone,
        'enhanced_recurrence':
            _buildTemplateRecurrencePayload(baseShift, resolvedEndDate),
        'recurrence': baseShift.recurrence.name,
        'recurrence_series_id': baseShift.recurrenceSeriesId,
        'series_created_at':
            baseShift.seriesCreatedAt?.toUtc().toIso8601String(),
        // Only include recurrence_end_date if specified; null = indefinite
        if (resolvedEndDate != null)
          'recurrence_end_date': _formatDateYYYYMMDD(resolvedEndDate),
        'recurrence_settings': baseShift.recurrenceSettings,
        'subject': baseShift.subject.name,
        'subject_id': baseShift.subjectId,
        'subject_display_name': baseShift.subjectDisplayName,
        'hourly_rate': baseShift.hourlyRate,
        'auto_generated_name': baseShift.autoGeneratedName,
        'custom_name': baseShift.customName,
        'notes': baseShift.notes,
        'category': baseShift.category.name,
        'leader_role': baseShift.leaderRole,
        'video_provider': baseShift.videoProvider.name,
        'created_by_admin_id': baseShift.createdByAdminId,
        'created_by_name': baseShift.createdByName,
        'created_by_email': baseShift.createdByEmail,
        'base_shift_id': baseShift.id,
        'base_shift_start': baseShift.shiftStart.toUtc().toIso8601String(),
        'base_shift_end': baseShift.shiftEnd.toUtc().toIso8601String(),
        'max_days_ahead': 70, // 10 weeks rolling window
      };

      final callable = _functions.httpsCallable('createShiftTemplate');
      await callable.call(payload);
      AppLogger.debug(
          'ShiftService: Created dev shift template for base shift ${baseShift.id}');
    } catch (e) {
      AppLogger.error('ShiftService: Error creating shift template: $e');
    }
  }

  static Future<void> _updateShiftTemplateFromShift(TeachingShift shift) async {
    if (!EnvironmentUtils.isShiftTemplateEnabled) return;
    final templateId = shift.templateId ?? shift.id;
    if (templateId.trim().isEmpty) return;

    try {
      final localStart = TimezoneUtils.convertToTimezone(
          shift.shiftStart, shift.adminTimezone);
      final localEnd =
          TimezoneUtils.convertToTimezone(shift.shiftEnd, shift.adminTimezone);
      final durationMinutes =
          shift.shiftEnd.difference(shift.shiftStart).inMinutes;

      final payload = <String, dynamic>{
        'templateId': templateId,
        'start_time': _formatTimeHHmm(localStart),
        'end_time': _formatTimeHHmm(localEnd),
        'duration_minutes': durationMinutes,
        'teacher_id': shift.teacherId,
        'teacher_name': shift.teacherName,
        'student_ids': shift.studentIds,
        'student_names': shift.studentNames,
        'subject': shift.subject.name,
        'subject_id': shift.subjectId,
        'subject_display_name': shift.subjectDisplayName,
        'hourly_rate': shift.hourlyRate,
        'custom_name': shift.customName,
        'auto_generated_name': shift.autoGeneratedName,
        'notes': shift.notes,
        'admin_timezone': shift.adminTimezone,
        'teacher_timezone': shift.teacherTimezone,
        'category': shift.category.name,
        'leader_role': shift.leaderRole,
        'video_provider': shift.videoProvider.name,
      };

      final callable = _functions.httpsCallable('updateShiftTemplate');
      await callable.call(payload);
    } catch (e) {
      AppLogger.warning('ShiftService: Failed to update shift template: $e');
    }
  }

  static Future<void> _excludeTemplateDateForShift(
    TeachingShift shift,
  ) async {
    if (!EnvironmentUtils.isShiftTemplateEnabled) return;
    final templateId = shift.templateId;
    if (templateId == null || templateId.trim().isEmpty) return;

    try {
      final localStart = TimezoneUtils.convertToTimezone(
          shift.shiftStart, shift.adminTimezone);
      final dateOnly = DateTime(
        localStart.year,
        localStart.month,
        localStart.day,
      );

      final callable = _functions.httpsCallable('excludeShiftTemplateDate');
      await callable.call({
        'templateId': templateId,
        'date': _formatDateYYYYMMDD(dateOnly),
        'admin_timezone': shift.adminTimezone,
      });
    } catch (e) {
      // Rethrow so deletes/edits don't proceed unprotected and get regenerated overnight.
      AppLogger.warning('ShiftService: Failed to exclude template date: $e');
      rethrow;
    }
  }

  static Future<void> deactivateShiftTemplate(
    String templateId, {
    String? reason,
  }) async {
    if (!EnvironmentUtils.isShiftTemplateEnabled) return;
    if (templateId.trim().isEmpty) return;
    try {
      final callable = _functions.httpsCallable('updateShiftTemplate');
      await callable.call({
        'templateId': templateId,
        'is_active': false,
        'deactivated_reason': reason ?? 'series_deleted',
      });
    } catch (e) {
      AppLogger.warning('ShiftService: Failed to deactivate template: $e');
      rethrow;
    }
  }

  /// Reactivate a deactivated shift template (resumes future shift generation)
  static Future<void> reactivateShiftTemplate(String templateId) async {
    if (!EnvironmentUtils.isShiftTemplateEnabled) return;
    if (templateId.trim().isEmpty) return;
    try {
      final callable = _functions.httpsCallable('updateShiftTemplate');
      await callable.call({
        'templateId': templateId,
        'is_active': true,
        'deactivated_reason': null,
      });
    } catch (e) {
      AppLogger.warning('ShiftService: Failed to reactivate template: $e');
    }
  }

  /// Reassign a shift template to another teacher (updates template + regenerates shifts)
  static Future<void> reassignShiftTemplate(
    String templateId, {
    required String newTeacherId,
    required String newTeacherName,
  }) async {
    if (!EnvironmentUtils.isShiftTemplateEnabled) return;
    if (templateId.trim().isEmpty) return;
    try {
      final callable = _functions.httpsCallable('updateShiftTemplate');
      await callable.call({
        'templateId': templateId,
        'teacher_id': newTeacherId,
        'teacher_name': newTeacherName,
      });
    } catch (e) {
      AppLogger.warning('ShiftService: Failed to reassign template: $e');
      rethrow;
    }
  }

  /// Update the weekdays and time slots for a shift template
  static Future<void> updateShiftTemplateDays(
    String templateId, {
    required List<int> selectedWeekdays,
    String? startTime,
    String? endTime,
    List<Map<String, dynamic>>? weekdayTimeSlots,
    bool? useDifferentTimesPerDay,
  }) async {
    if (!EnvironmentUtils.isShiftTemplateEnabled) return;
    if (templateId.trim().isEmpty) return;
    try {
      final payload = <String, dynamic>{
        'templateId': templateId,
        'enhanced_recurrence': {
          'selectedWeekdays': selectedWeekdays,
          if (weekdayTimeSlots != null) 'weekdayTimeSlots': weekdayTimeSlots,
          if (useDifferentTimesPerDay != null)
            'useDifferentTimesPerDay': useDifferentTimesPerDay,
        },
      };
      if (startTime != null) payload['start_time'] = startTime;
      if (endTime != null) payload['end_time'] = endTime;

      // CRITICAL: Always calculate and send duration_minutes when times are provided
      // This ensures the backend can regenerate shifts with correct duration
      if (startTime != null && endTime != null) {
        final startParts = startTime.split(':');
        final endParts = endTime.split(':');
        if (startParts.length == 2 && endParts.length == 2) {
          try {
            final startMinutes =
                int.parse(startParts[0]) * 60 + int.parse(startParts[1]);
            final endMinutes =
                int.parse(endParts[0]) * 60 + int.parse(endParts[1]);
            int durationMinutes = endMinutes - startMinutes;
            if (durationMinutes <= 0)
              durationMinutes += 24 * 60; // Cross-midnight
            payload['duration_minutes'] = durationMinutes;
          } catch (e) {
            AppLogger.warning(
                'Failed to parse time for duration calculation: $e');
          }
        }
      }

      final callable = _functions.httpsCallable('updateShiftTemplate');
      await callable.call(payload);
    } catch (e) {
      AppLogger.warning('ShiftService: Failed to update template days: $e');
      rethrow;
    }
  }

  /// Get all shift templates (for template management)
  static Future<List<Map<String, dynamic>>> getShiftTemplates({
    String? teacherId,
    bool activeOnly = true,
  }) async {
    try {
      Query query = FirebaseFirestore.instance.collection('shift_templates');
      if (teacherId != null) {
        query = query.where('teacher_id', isEqualTo: teacherId);
      }
      if (activeOnly) {
        query = query.where('is_active', isEqualTo: true);
      }
      final snapshot = await query.get();
      return snapshot.docs.map((doc) {
        final data = doc.data() as Map<String, dynamic>;
        data['id'] = doc.id;
        return data;
      }).toList();
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      if (!missingIndex) {
        AppLogger.error(
            'ShiftService: Failed to get shift templates: $firestoreError');
        return [];
      }
      AppLogger.warning(
          'ShiftService: Missing composite index for shift_templates (teacher_id + is_active). Falling back to full scan.');
      try {
        final snapshot = await FirebaseFirestore.instance
            .collection('shift_templates')
            .get();
        var list = snapshot.docs.map((doc) {
          final data = doc.data() as Map<String, dynamic>;
          data['id'] = doc.id;
          return data;
        }).toList();
        if (teacherId != null) {
          list = list.where((t) => t['teacher_id'] == teacherId).toList();
        }
        if (activeOnly) {
          list = list.where((t) => t['is_active'] != false).toList();
        }
        return list;
      } catch (e) {
        AppLogger.error(
            'ShiftService: Fallback get shift templates failed: $e');
        return [];
      }
    } catch (e) {
      AppLogger.error('ShiftService: Failed to get shift templates: $e');
      return [];
    }
  }

  /// Get shifts for a specific teacher
  static Stream<List<TeachingShift>> getTeacherShifts(
    String teacherId, {
    DateTime? start,
    DateTime? end,
  }) {
    Query query = _shiftsCollection.where('teacher_id', isEqualTo: teacherId);
    if (start != null) {
      query = query.where('shift_start',
          isGreaterThanOrEqualTo: Timestamp.fromDate(start));
    }
    if (end != null) {
      query = query.where('shift_start', isLessThan: Timestamp.fromDate(end));
    }

    return query.snapshots().map((snapshot) {
      final opId =
          PerformanceLogger.newOperationId('ShiftService.getTeacherShifts');
      PerformanceLogger.startTimer(opId, metadata: {
        'teacher_id': teacherId,
        'doc_count': snapshot.docs.length,
      });
      try {
        PerformanceLogger.checkpoint(opId, 'parsing_start');
        final shifts = <TeachingShift>[];
        int parseErrors = 0;
        final parseStopwatch = Stopwatch()..start();
        for (var doc in snapshot.docs) {
          try {
            shifts.add(TeachingShift.fromFirestore(doc));
          } catch (e) {
            AppLogger.error('Error parsing shift document ${doc.id}: $e');
            parseErrors++;
            // Skip invalid documents and continue
          }
        }
        parseStopwatch.stop();
        final parseMs = parseStopwatch.elapsedMilliseconds;
        final avgParseMs =
            snapshot.docs.isEmpty ? 0.0 : parseMs / snapshot.docs.length;
        PerformanceLogger.checkpoint(opId, 'parsing_complete', metadata: {
          'shift_count': shifts.length,
          'parse_errors': parseErrors,
          'parse_time_ms': parseMs,
          'avg_parse_ms_per_doc': avgParseMs.toStringAsFixed(3),
        });

        // Sort by shift_start since we can't use orderBy in query without index
        final sortStopwatch = Stopwatch()..start();
        shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
        sortStopwatch.stop();
        PerformanceLogger.checkpoint(opId, 'sorting_complete', metadata: {
          'sort_time_ms': sortStopwatch.elapsedMilliseconds,
        });

        PerformanceLogger.endTimer(opId, metadata: {
          'total_shifts': shifts.length,
          'doc_count': snapshot.docs.length,
          'parse_errors': parseErrors,
        });
        return shifts;
      } catch (e) {
        AppLogger.error('Error processing teacher shifts stream: $e');
        PerformanceLogger.endTimer(opId, metadata: {
          'error': e.toString(),
          'teacher_id': teacherId,
        });
        return <TeachingShift>[];
      }
    }).handleError((error, stackTrace) {
      AppLogger.error('Firestore stream error in getTeacherShifts: $error');
      AppLogger.error('Stack trace: $stackTrace');
    });
  }

  static Future<List<TeachingShift>> fetchTeacherShifts(
    String teacherId, {
    DateTime? start,
    DateTime? end,
  }) async {
    Query query = _shiftsCollection.where('teacher_id', isEqualTo: teacherId);
    if (start != null) {
      query = query.where('shift_start',
          isGreaterThanOrEqualTo: Timestamp.fromDate(start));
    }
    if (end != null) {
      query = query.where('shift_start', isLessThan: Timestamp.fromDate(end));
    }

    final snapshot = await _getShiftQueryWithCacheFallback(
      query,
      operationName: 'ShiftService.fetchTeacherShifts',
    );
    return _parseFetchedShiftSnapshot(
      snapshot,
      operationName: 'ShiftService.fetchTeacherShifts',
      metadata: {'teacher_id': teacherId},
    );
  }

  /// Get all shifts (admin view)
  static Stream<List<TeachingShift>> getAllShifts({
    DateTime? start,
    DateTime? end,
  }) {
    Query query = _shiftsCollection;
    if (start != null) {
      query = query.where('shift_start',
          isGreaterThanOrEqualTo: Timestamp.fromDate(start));
    }
    if (end != null) {
      query = query.where('shift_start', isLessThan: Timestamp.fromDate(end));
    }

    return query.snapshots().map((snapshot) {
      final opId =
          PerformanceLogger.newOperationId('ShiftService.getAllShifts');
      PerformanceLogger.startTimer(opId, metadata: {
        'doc_count': snapshot.docs.length,
      });
      try {
        PerformanceLogger.checkpoint(opId, 'parsing_start');
        final shifts = <TeachingShift>[];
        int parseErrors = 0;
        final parseStopwatch = Stopwatch()..start();
        for (var doc in snapshot.docs) {
          try {
            shifts.add(TeachingShift.fromFirestore(doc));
          } catch (e) {
            AppLogger.error('Error parsing shift document ${doc.id}: $e');
            parseErrors++;
            // Skip invalid documents and continue
          }
        }
        parseStopwatch.stop();
        final parseMs = parseStopwatch.elapsedMilliseconds;
        final avgParseMs =
            snapshot.docs.isEmpty ? 0.0 : parseMs / snapshot.docs.length;
        PerformanceLogger.checkpoint(opId, 'parsing_complete', metadata: {
          'shift_count': shifts.length,
          'parse_errors': parseErrors,
          'parse_time_ms': parseMs,
          'avg_parse_ms_per_doc': avgParseMs.toStringAsFixed(3),
        });

        // Sort by shift_start for consistent ordering
        final sortStopwatch = Stopwatch()..start();
        shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
        sortStopwatch.stop();
        PerformanceLogger.checkpoint(opId, 'sorting_complete', metadata: {
          'sort_time_ms': sortStopwatch.elapsedMilliseconds,
        });

        PerformanceLogger.endTimer(opId, metadata: {
          'total_shifts': shifts.length,
          'doc_count': snapshot.docs.length,
          'parse_errors': parseErrors,
        });
        return shifts;
      } catch (e) {
        AppLogger.error('Error processing all shifts stream: $e');
        PerformanceLogger.endTimer(opId, metadata: {
          'error': e.toString(),
          'doc_count': snapshot.docs.length,
        });
        return <TeachingShift>[];
      }
    }).handleError((error, stackTrace) {
      AppLogger.error('Firestore stream error in getAllShifts: $error');
      AppLogger.error('Stack trace: $stackTrace');
    });
  }

  static Future<List<TeachingShift>> fetchAllShifts({
    DateTime? start,
    DateTime? end,
  }) async {
    Query query = _shiftsCollection;
    if (start != null) {
      query = query.where('shift_start',
          isGreaterThanOrEqualTo: Timestamp.fromDate(start));
    }
    if (end != null) {
      query = query.where('shift_start', isLessThan: Timestamp.fromDate(end));
    }

    final snapshot = await _getShiftQueryWithCacheFallback(
      query,
      operationName: 'ShiftService.fetchAllShifts',
    );
    return _parseFetchedShiftSnapshot(
      snapshot,
      operationName: 'ShiftService.fetchAllShifts',
    );
  }

  static Future<int?> fetchAllShiftsCount() async {
    try {
      final snapshot = await _shiftsCollection.count().get();
      return snapshot.count;
    } catch (e) {
      AppLogger.warning('Error counting all shifts: $e');
      return null;
    }
  }

  static Future<ShiftFetchPage> fetchAllShiftsPage({
    int limit = 400,
    DocumentSnapshot? startAfterDocument,
    DateTime? start,
    DateTime? end,
  }) async {
    Query query = _shiftsCollection;
    if (start != null) {
      query = query.where('shift_start',
          isGreaterThanOrEqualTo: Timestamp.fromDate(start));
    }
    if (end != null) {
      query = query.where('shift_start', isLessThan: Timestamp.fromDate(end));
    }
    query = query.orderBy('shift_start').limit(limit);
    if (startAfterDocument != null) {
      query = query.startAfterDocument(startAfterDocument);
    }

    final snapshot = await _getShiftQueryWithCacheFallback(
      query,
      operationName: 'ShiftService.fetchAllShiftsPage',
    );
    final shifts = _parseFetchedShiftSnapshot(
      snapshot,
      operationName: 'ShiftService.fetchAllShiftsPage',
      metadata: {
        'limit': limit,
        'has_cursor': startAfterDocument != null,
      },
    );
    return ShiftFetchPage(
      shifts: shifts,
      lastDocument: snapshot.docs.isEmpty ? null : snapshot.docs.last,
      hasMore: snapshot.docs.length == limit,
    );
  }

  static Future<QuerySnapshot> _getShiftQueryWithCacheFallback(
    Query query, {
    required String operationName,
  }) async {
    try {
      return await query.get(const GetOptions(source: Source.serverAndCache));
    } on FirebaseException catch (e) {
      if (e.code != 'unavailable') rethrow;
      AppLogger.error(
        '$operationName: server read unavailable, using cached shifts: $e',
      );
      return query.get(const GetOptions(source: Source.cache));
    }
  }

  static List<TeachingShift> _parseFetchedShiftSnapshot(
    QuerySnapshot snapshot, {
    required String operationName,
    Map<String, Object?> metadata = const {},
  }) {
    final opId = PerformanceLogger.newOperationId(operationName);
    PerformanceLogger.startTimer(opId, metadata: {
      ...metadata,
      'doc_count': snapshot.docs.length,
    });

    try {
      PerformanceLogger.checkpoint(opId, 'parsing_start');
      final shifts = <TeachingShift>[];
      var parseErrors = 0;
      final parseStopwatch = Stopwatch()..start();

      for (final doc in snapshot.docs) {
        try {
          shifts.add(TeachingShift.fromFirestore(doc));
        } catch (e) {
          AppLogger.error('Error parsing shift document ${doc.id}: $e');
          parseErrors++;
        }
      }

      parseStopwatch.stop();
      final parseMs = parseStopwatch.elapsedMilliseconds;
      final avgParseMs =
          snapshot.docs.isEmpty ? 0.0 : parseMs / snapshot.docs.length;
      PerformanceLogger.checkpoint(opId, 'parsing_complete', metadata: {
        'shift_count': shifts.length,
        'parse_errors': parseErrors,
        'parse_time_ms': parseMs,
        'avg_parse_ms_per_doc': avgParseMs.toStringAsFixed(3),
      });

      final sortStopwatch = Stopwatch()..start();
      shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
      sortStopwatch.stop();
      PerformanceLogger.checkpoint(opId, 'sorting_complete', metadata: {
        'sort_time_ms': sortStopwatch.elapsedMilliseconds,
      });

      PerformanceLogger.endTimer(opId, metadata: {
        ...metadata,
        'total_shifts': shifts.length,
        'doc_count': snapshot.docs.length,
        'parse_errors': parseErrors,
      });
      return shifts;
    } catch (e) {
      AppLogger.error('Error processing shift snapshot: $e');
      PerformanceLogger.endTimer(opId, metadata: {
        ...metadata,
        'error': e.toString(),
        'doc_count': snapshot.docs.length,
      });
      return <TeachingShift>[];
    }
  }

  /// Get shifts for a specific student (where student is assigned to the class)
  static Stream<List<TeachingShift>> getStudentShifts(String studentId) {
    return _shiftsCollection
        .where('student_ids', arrayContains: studentId)
        .snapshots()
        .map((snapshot) {
      try {
        final shifts = <TeachingShift>[];
        for (var doc in snapshot.docs) {
          try {
            shifts.add(TeachingShift.fromFirestore(doc));
          } catch (e) {
            AppLogger.error('Error parsing shift document ${doc.id}: $e');
            // Skip invalid documents and continue
          }
        }

        // Only expose teaching shifts in the classes view — Leader Duty,
        // meeting, and training shifts are admin-only and must not appear.
        final teachingShifts =
            shifts.where((s) => s.category == ShiftCategory.teaching).toList();

        // Sort by shift_start for consistent ordering
        teachingShifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));

        return teachingShifts;
      } catch (e) {
        AppLogger.error('Error processing student shifts stream: $e');
        return <TeachingShift>[];
      }
    }).handleError((error, stackTrace) {
      AppLogger.error('Firestore stream error in getStudentShifts: $error');
      AppLogger.error('Stack trace: $stackTrace');
    });
  }

  /// Get upcoming shifts for a student.
  ///
  /// By default, returns the next 7 days. Pass `daysAhead: null` to fetch all
  /// upcoming shifts (no upper bound).
  static Future<List<TeachingShift>> getUpcomingShiftsForStudent(
    String studentId, {
    int? daysAhead = 7,
  }) async {
    try {
      final now = DateTime.now();
      final DateTime? futureLimit =
          daysAhead == null ? null : now.add(Duration(days: daysAhead));

      // Query shifts where student is assigned
      Query query = _shiftsCollection
          .where('student_ids', arrayContains: studentId)
          .where('shift_start',
              isGreaterThanOrEqualTo: Timestamp.fromDate(now));

      if (futureLimit != null) {
        query = query.where('shift_start',
            isLessThan: Timestamp.fromDate(futureLimit));
      }

      final snapshot = await query.get();

      final shifts = snapshot.docs
          .map((doc) => TeachingShift.fromFirestore(doc))
          .where((s) => s.category == ShiftCategory.teaching)
          .toList();

      // Sort by shift start time
      shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));

      return shifts;
    } on FirebaseException catch (firestoreError) {
      final missingIndex = firestoreError.code == 'failed-precondition' &&
          (firestoreError.message?.contains('index') ?? false);
      if (!missingIndex) {
        AppLogger.error(
            'Error getting upcoming shifts for student: $firestoreError');
        return [];
      }

      // Fallback (no composite index available): fetch all shifts for student,
      // then filter by date range in-memory.
      try {
        final now = DateTime.now();
        final DateTime? futureLimit =
            daysAhead == null ? null : now.add(Duration(days: daysAhead));

        final snapshot = await _shiftsCollection
            .where('student_ids', arrayContains: studentId)
            .get();

        final shifts = snapshot.docs
            .map((doc) => TeachingShift.fromFirestore(doc))
            .where((shift) {
          if (shift.category != ShiftCategory.teaching) return false;
          if (shift.shiftStart.isBefore(now)) return false;
          if (futureLimit != null && !shift.shiftStart.isBefore(futureLimit)) {
            return false;
          }
          return true;
        }).toList();

        shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
        return shifts;
      } catch (e) {
        AppLogger.error(
            'Error (fallback) getting upcoming shifts for student: $e');
        return [];
      }
    } catch (e) {
      AppLogger.error('Error getting upcoming shifts for student: $e');
      return [];
    }
  }

  /// Get today's shifts for a student
  static Future<List<TeachingShift>> getTodayShiftsForStudent(
    String studentId,
  ) async {
    try {
      final today = DateTime.now();
      final startOfDay = DateTime(today.year, today.month, today.day);
      final endOfDay = startOfDay.add(const Duration(days: 1));

      final snapshot = await _shiftsCollection
          .where('student_ids', arrayContains: studentId)
          .where('shift_start',
              isGreaterThanOrEqualTo: Timestamp.fromDate(startOfDay))
          .where('shift_start', isLessThan: Timestamp.fromDate(endOfDay))
          .get();

      final shifts = snapshot.docs
          .map((doc) => TeachingShift.fromFirestore(doc))
          .where((s) => s.category == ShiftCategory.teaching)
          .toList();

      shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));

      return shifts;
    } catch (e) {
      AppLogger.error('Error getting today\'s shifts for student: $e');
      return [];
    }
  }

  /// Get shifts for today
  static Future<List<TeachingShift>> getTodayShifts(String teacherId) async {
    try {
      final today = DateTime.now();
      final startOfDay = DateTime(today.year, today.month, today.day);
      final endOfDay = startOfDay.add(const Duration(days: 1));

      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .where('shift_start',
              isGreaterThanOrEqualTo: Timestamp.fromDate(startOfDay))
          .where('shift_start', isLessThan: Timestamp.fromDate(endOfDay))
          .get();

      return snapshot.docs
          .map((doc) => TeachingShift.fromFirestore(doc))
          .toList();
    } catch (e) {
      AppLogger.error('Error getting today\'s shifts: $e');
      return [];
    }
  }

  /// Helper to check if clock-in is allowed for a shift right now.
  /// Used to unify clock-in rules across the dashboard and shift details.
  static bool canClockInNow(TeachingShift shift) {
    if (shift.isClockedIn) {
      return false;
    }

    final now = DateTime.now();
    final shiftStart = shift.shiftStart;
    final shiftEnd = shift.shiftEnd;

    // Window: from 1 minute before start until the end of the shift.
    // We allow a 1-minute buffer for "programmed" or early clock-in readiness.
    final clockInWindowStart = shiftStart.subtract(const Duration(minutes: 1));

    return (now.isAfter(clockInWindowStart) ||
            now.isAtSameMomentAs(clockInWindowStart)) &&
        now.isBefore(shiftEnd) &&
        (shift.status == ShiftStatus.scheduled ||
            shift.status == ShiftStatus.active);
  }

  /// Get current active shift for teacher
  static Future<TeachingShift?> getCurrentActiveShift(String teacherId) async {
    try {
      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .where('status', isEqualTo: 'active')
          .limit(1)
          .get();

      if (snapshot.docs.isEmpty) return null;

      final shift = TeachingShift.fromFirestore(snapshot.docs.first);

      // Verify shift is actually current
      if (shift.isCurrentlyActive || shift.canClockIn) {
        return shift;
      }

      return null;
    } catch (e) {
      AppLogger.error('Error getting current active shift: $e');
      return null;
    }
  }

  /// Update shift status
  static Future<void> updateShiftStatus(
      String shiftId, ShiftStatus status) async {
    try {
      // First, update the Firestore status
      await _shiftsCollection.doc(shiftId).update({
        'status': status.name,
        'last_modified': Timestamp.fromDate(DateTime.now()),
      });
      AppLogger.info('Shift status updated in Firestore to: ${status.name}');

      // Then, attempt to reschedule lifecycle tasks (non-blocking)
      try {
        final snapshot = await _shiftsCollection.doc(shiftId).get();
        if (snapshot.exists) {
          final shift = TeachingShift.fromFirestore(snapshot);
          final shouldCancel = status == ShiftStatus.cancelled;
          await _scheduleShiftLifecycleTasks(shift, cancel: shouldCancel);
          AppLogger.info(
              'Lifecycle tasks rescheduled successfully for shift $shiftId');
        }
      } catch (scheduleError) {
        // Log the error but don't fail the entire operation
        // The status update was successful, tasks scheduling is optional
        AppLogger.warning(
            'Warning: Failed to reschedule lifecycle tasks for shift $shiftId: $scheduleError. '
            'Status update was successful.');
      }
    } catch (e) {
      AppLogger.error('Error updating shift status: $e');
      throw Exception('Failed to update shift status');
    }
  }

  /// Delete a shift and all related data (timesheets, form responses, etc.)
  /// A class may be deleted only before it starts. After that it is a record
  /// of attendance and pay; the database refuses the delete too.
  static bool canDeleteShift(TeachingShift shift, {DateTime? now}) {
    final at = (now ?? DateTime.now()).toUtc();
    if (!shift.shiftStart.toUtc().isAfter(at)) return false;
    return shift.status == ShiftStatus.scheduled ||
        shift.status == ShiftStatus.missed ||
        shift.status == ShiftStatus.cancelled;
  }

  /// True when anyone clocked in to this class.
  static Future<bool> shiftHasClockIn(String shiftId) async {
    final snap = await _firestore
        .collection('timesheet_entries')
        .where('shift_id', isEqualTo: shiftId)
        .limit(1)
        .get();
    return snap.docs.isNotEmpty;
  }

  /// A past class that should never have existed is cancelled, not deleted:
  /// it stops counting as missed and the record stays. A class someone
  /// clocked in to was taught and is refused.
  static Future<void> cancelPastShift(TeachingShift shift) async {
    if (shift.status == ShiftStatus.cancelled) return;
    if (await shiftHasClockIn(shift.id)) {
      throw const PastShiftCancelRefused();
    }
    final user = FirebaseAuth.instance.currentUser;
    await _shiftsCollection.doc(shift.id).update({
      'status': ShiftStatus.cancelled.name,
      'cancelled_at': FieldValue.serverTimestamp(),
      'cancelled_by': user?.uid,
      'cancelled_by_name': user?.displayName ?? user?.email,
      'last_modified': FieldValue.serverTimestamp(),
    });
  }

  static Future<void> deleteShift(String shiftId) async {
    TeachingShift? existingShift;
    final snapshot = await _shiftsCollection.doc(shiftId).get();
    if (snapshot.exists) {
      existingShift = TeachingShift.fromFirestore(snapshot);
      if (!canDeleteShift(existingShift)) throw const PastShiftDeleteRefused();
    }
    try {
      if (existingShift != null) {
        try {
          await _scheduleShiftLifecycleTasks(existingShift, cancel: true);
        } catch (scheduleError) {
          AppLogger.error(
              'ShiftService: Warning - unable to cancel lifecycle tasks for shift $shiftId: $scheduleError');
        }
        if (EnvironmentUtils.isShiftTemplateEnabled &&
            existingShift.templateId != null) {
          await _excludeTemplateDateForShift(existingShift);
        }
      }

      // Timesheets and class forms are pay and attendance records; they are
      // never removed along with a class.
      await _shiftsCollection.doc(shiftId).delete();
      AppLogger.error('Shift deleted successfully along with all related data');
    } catch (e) {
      AppLogger.error('Error deleting shift: $e');
      throw Exception('Failed to delete shift');
    }
  }

  /// Delete all data related to a shift (timesheets, form responses, etc.)
  /// Delete multiple shifts at once. Classes that already started are kept
  /// (they are records); returns how many were kept for that reason.
  static Future<int> deleteMultipleShifts(List<String> shiftIds) async {
    int keptStarted = 0;
    try {
      AppLogger.debug('ShiftService: Deleting ${shiftIds.length} shifts');

      final schedulingFutures = <Future<void>>[];
      final idsToDelete = <String>[];
      final exclusionFailures = <String>[];

      // Template-generated shifts must exclude their date before hard-delete,
      // otherwise the nightly cron regenerates them.
      for (String shiftId in shiftIds) {
        final docRef = _shiftsCollection.doc(shiftId);
        final snapshot = await docRef.get();
        if (snapshot.exists) {
          final shift = TeachingShift.fromFirestore(snapshot);
          if (!canDeleteShift(shift)) {
            keptStarted++;
            continue;
          }
          schedulingFutures.add(_scheduleShiftLifecycleTasks(shift,
                  cancel: true)
              .catchError((error) => AppLogger.error(
                  'ShiftService: Warning - unable to cancel lifecycle tasks for shift ${shift.id}: $error')));

          if (EnvironmentUtils.isShiftTemplateEnabled &&
              shift.templateId != null) {
            try {
              await _excludeTemplateDateForShift(shift);
            } catch (e) {
              AppLogger.error(
                  'ShiftService: Aborting delete for shift $shiftId - failed to exclude template date: $e');
              exclusionFailures.add(shiftId);
              continue;
            }
          }
        }
        idsToDelete.add(shiftId);
      }

      if (idsToDelete.isNotEmpty) {
        final batch = FirebaseFirestore.instance.batch();
        for (String shiftId in idsToDelete) {
          batch.delete(_shiftsCollection.doc(shiftId));
        }
        await batch.commit();
      }
      if (schedulingFutures.isNotEmpty) {
        await Future.wait(schedulingFutures);
      }
      AppLogger.error(
          'ShiftService: Successfully deleted ${idsToDelete.length} shifts along with all related data');
      if (exclusionFailures.isNotEmpty) {
        throw Exception(
            'Failed to exclude template dates for ${exclusionFailures.length} shift(s); those shifts were not deleted.');
      }
      return keptStarted;
    } catch (e) {
      AppLogger.error('Error deleting multiple shifts: $e');
      if (e is Exception &&
          e.toString().contains('Failed to exclude template dates')) {
        rethrow;
      }
      throw Exception('Failed to delete multiple shifts');
    }
  }

  /// Delete all shifts for a specific teacher
  static Future<int> deleteAllShiftsByTeacher(String teacherId) async {
    try {
      AppLogger.debug(
          'ShiftService: Deleting all shifts for teacher: $teacherId');

      // Get all shifts for this teacher
      final querySnapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .get();

      if (querySnapshot.docs.isEmpty) {
        AppLogger.debug(
            'ShiftService: No shifts found for teacher: $teacherId');
        return 0;
      }

      // Only classes that have not started go; the teacher's past classes
      // are attendance and pay records and stay.
      final schedulingFutures = <Future<void>>[];
      final upcoming = <QueryDocumentSnapshot>[];
      for (QueryDocumentSnapshot doc in querySnapshot.docs) {
        final shift = TeachingShift.fromFirestore(doc);
        if (!canDeleteShift(shift)) continue;
        upcoming.add(doc);
        schedulingFutures.add(_scheduleShiftLifecycleTasks(shift, cancel: true)
            .catchError((error) => AppLogger.error(
                'ShiftService: Warning - unable to cancel lifecycle tasks for shift ${shift.id}: $error')));
      }

      for (var i = 0; i < upcoming.length; i += 450) {
        final batch = FirebaseFirestore.instance.batch();
        for (final doc in upcoming.skip(i).take(450)) {
          batch.delete(doc.reference);
        }
        await batch.commit();
      }
      if (schedulingFutures.isNotEmpty) {
        await Future.wait(schedulingFutures);
      }

      final deletedCount = upcoming.length;
      AppLogger.error(
          'ShiftService: Successfully deleted $deletedCount shifts for teacher: $teacherId');
      return deletedCount;
    } catch (e) {
      AppLogger.error('Error deleting shifts by teacher: $e');
      throw Exception('Failed to delete teacher shifts');
    }
  }

  /// Update shift details
  static Future<void> updateShift(
    TeachingShift shift, {
    bool skipTemplateExclusion = false,
  }) async {
    final normalizedTimezone =
        TimezoneUtils.normalizeTimezone(shift.adminTimezone, fallback: 'UTC');
    var normalizedShift = normalizedTimezone == shift.adminTimezone
        ? shift
        : shift.copyWith(adminTimezone: normalizedTimezone);
    final effectiveVideoProvider = _videoProviderForShiftKind(
      category: normalizedShift.category,
      studentIds: normalizedShift.studentIds,
    );
    if (normalizedShift.videoProvider != effectiveVideoProvider) {
      normalizedShift = normalizedShift.copyWith(
        videoProvider: effectiveVideoProvider,
      );
    }

    _throwIfZoomHubShiftTimingBlocked(
      shiftStart: normalizedShift.shiftStart,
      shiftEnd: normalizedShift.shiftEnd,
      adminTimezone: normalizedShift.adminTimezone,
      category: normalizedShift.category,
      videoProvider: normalizedShift.videoProvider,
    );

    try {
      await _throwIfZoomHubCapacityBlocked(
        shift: normalizedShift,
        operation: 'update_shift',
        source: 'shift_service_update_shift',
        existingShiftId: normalizedShift.id,
      );

      TeachingShift? existingShift;
      final snapshot = await _shiftsCollection.doc(shift.id).get();
      if (snapshot.exists) {
        existingShift = TeachingShift.fromFirestore(snapshot);
      }

      // Re-validate the teacher's schedule when this edit moves the shift to
      // a different teacher or time; other edits (students, subject, notes)
      // must keep working even on legacy shifts that already overlap.
      final movesTeacherOrTime = existingShift == null ||
          existingShift.teacherId != normalizedShift.teacherId ||
          !existingShift.shiftStart
              .isAtSameMomentAs(normalizedShift.shiftStart) ||
          !existingShift.shiftEnd.isAtSameMomentAs(normalizedShift.shiftEnd);
      if (movesTeacherOrTime) {
        await _throwIfTeacherScheduleConflict(normalizedShift);
      }

      if (!(EnvironmentUtils.isShiftTemplateEnabled &&
          !skipTemplateExclusion)) {
        existingShift = null;
      }

      final updateData = normalizedShift.toFirestore();
      _removeSubjectFieldsForLeaderShift(normalizedShift, updateData);
      if (normalizedShift.templateId != null ||
          normalizedShift.generatedFromTemplate) {
        // Protect admin edits from nightly template regeneration overwrite.
        updateData['admin_modified'] = true;
        updateData['admin_modified_at'] = FieldValue.serverTimestamp();
      }
      await _shiftsCollection.doc(shift.id).update(updateData);
      AppLogger.info('Shift updated successfully in Firestore');

      if (existingShift != null &&
          existingShift.templateId != null &&
          (existingShift.shiftStart != normalizedShift.shiftStart ||
              existingShift.shiftEnd != normalizedShift.shiftEnd)) {
        await _excludeTemplateDateForShift(existingShift);
      }
    } catch (e) {
      if (e is ShiftGuardrailException) rethrow;
      AppLogger.error('Error updating shift in Firestore: $e');
      throw Exception('Failed to update shift');
    }

    // Best-effort: reschedule lifecycle tasks. This should not block shift edits,
    // since task scheduling can fail transiently (e.g., Cloud Tasks de-dup).
    try {
      final shouldCancel = normalizedShift.status == ShiftStatus.cancelled;
      await _scheduleShiftLifecycleTasks(normalizedShift, cancel: shouldCancel);
      AppLogger.info(
          'ShiftService: Lifecycle tasks rescheduled successfully for shift ${shift.id}');
    } catch (e) {
      AppLogger.warning(
          'ShiftService: Warning - unable to reschedule lifecycle tasks for shift ${shift.id}: $e. '
          'Shift update was successful.');
    }
  }

  /// Update shift directly without re-scheduling lifecycle tasks
  /// Use for quick edits like time changes
  /// Automatically checks if shift should be completed based on new end time
  /// Also recalculates timesheet payment when shift times change
  static Future<void> updateShiftDirect(TeachingShift shift) async {
    var normalizedShift = shift;
    final effectiveVideoProvider = _videoProviderForShiftKind(
      category: normalizedShift.category,
      studentIds: normalizedShift.studentIds,
    );
    if (normalizedShift.videoProvider != effectiveVideoProvider) {
      normalizedShift = normalizedShift.copyWith(
        videoProvider: effectiveVideoProvider,
      );
    }

    _throwIfZoomHubShiftTimingBlocked(
      shiftStart: normalizedShift.shiftStart,
      shiftEnd: normalizedShift.shiftEnd,
      adminTimezone: normalizedShift.adminTimezone,
      category: normalizedShift.category,
      videoProvider: normalizedShift.videoProvider,
    );

    try {
      await _throwIfZoomHubCapacityBlocked(
        shift: normalizedShift,
        operation: 'update_shift_direct',
        source: 'shift_service_update_shift_direct',
        existingShiftId: normalizedShift.id,
      );

      // Quick edits can also move a shift to another teacher or time, so they
      // get the same schedule-conflict validation as full edits.
      final prevSnapshot = await _shiftsCollection.doc(shift.id).get();
      final prevShift = prevSnapshot.exists
          ? TeachingShift.fromFirestore(prevSnapshot)
          : null;
      final movesTeacherOrTime = prevShift == null ||
          prevShift.teacherId != normalizedShift.teacherId ||
          !prevShift.shiftStart.isAtSameMomentAs(normalizedShift.shiftStart) ||
          !prevShift.shiftEnd.isAtSameMomentAs(normalizedShift.shiftEnd);
      if (movesTeacherOrTime) {
        await _throwIfTeacherScheduleConflict(normalizedShift);
      }

      final now = DateTime.now();
      final updateData = normalizedShift.toFirestore();

      // Get timesheet entries for this shift. Merge both legacy shift id fields
      // so quick edits use the same grouping inputs as audit/payroll.
      final timesheetSnapshot = await _firestore
          .collection('timesheet_entries')
          .where('shift_id', isEqualTo: shift.id)
          .get();
      final timesheetAltSnapshot = await _firestore
          .collection('timesheet_entries')
          .where('shiftId', isEqualTo: shift.id)
          .get();
      final timesheetDocs = {
        for (final doc in timesheetSnapshot.docs) doc.id: doc,
        for (final doc in timesheetAltSnapshot.docs) doc.id: doc,
      }.values.toList();

      final formsSnapshot = await _firestore
          .collection('form_responses')
          .where('shiftId', isEqualTo: shift.id)
          .get();
      final shiftMap = Map<String, dynamic>.from(updateData);

      int totalWorkedMinutes = 0;
      bool hasClockIn = shift.clockInTime != null;

      // Calculate worked minutes from timesheet entries AND recalculate payment
      final batch = _firestore.batch();
      bool hasTimesheetUpdates = false;

      for (var doc in timesheetDocs) {
        final data = doc.data();
        final clockIn = data['clock_in_timestamp'] as Timestamp?;
        final clockOut = data['clock_out_timestamp'] as Timestamp?;

        if (clockIn != null) {
          hasClockIn = true;
          final clockInTime = clockIn.toDate();

          if (clockOut != null) {
            final hourlyRate = shift.category == ShiftCategory.teaching
                ? (shift.hourlyRate > 0
                    ? shift.hourlyRate
                    : (data['hourly_rate'] as num?)?.toDouble() ?? 0.0)
                : await WageManagementService.getEffectiveWageForUser(
                    shift.teacherId);
            final perEntryShift = Map<String, dynamic>.from(shiftMap)
              ..['hourly_rate'] = hourlyRate;
            final perEntryResult = ShiftSessionAggregator.computeSession(
              perEntryShift,
              [Map<String, dynamic>.from(data)],
              const [],
            );

            final billableMinutes =
                ShiftSessionAggregator.workedMinutesCeil(perEntryResult);
            final newPayment = perEntryResult.realPay;

            // Update timesheet with recalculated payment
            final timesheetUpdates = <String, dynamic>{
              'payment_amount': newPayment,
              'total_pay': newPayment,
              'hourly_rate': hourlyRate,
              'pay_rate_source': shift.category == ShiftCategory.teaching
                  ? 'teaching_shift_rate'
                  : 'staff_wage_rate',
              'is_subject_billable': shift.category == ShiftCategory.teaching,
              'scheduled_start': Timestamp.fromDate(shift.shiftStart),
              'scheduled_end': Timestamp.fromDate(shift.shiftEnd),
              'scheduled_duration_minutes': shift.scheduledDurationMinutes,
              'payment_recalculated_at': Timestamp.fromDate(now),
              'updated_at': FieldValue.serverTimestamp(),
            };

            batch.update(doc.reference, timesheetUpdates);
            hasTimesheetUpdates = true;

            AppLogger.info(
                'ShiftService: Recalculated payment for timesheet ${doc.id}: '
                'worked ${billableMinutes} min @ \$${hourlyRate}/hr = \$${newPayment.toStringAsFixed(2)}');
          } else {
            // No clock-out yet, just count worked time from clock-in
            final worked = (clockOut?.toDate() ?? shift.shiftEnd)
                .difference(clockInTime)
                .inMinutes;
            if (worked > 0) {
              totalWorkedMinutes += worked;
            }
          }
        }
      }

      final aggregateResult = ShiftSessionAggregator.computeSession(
        shiftMap,
        timesheetDocs
            .map((doc) => Map<String, dynamic>.from(doc.data()))
            .toList(),
        formsSnapshot.docs
            .map((doc) => Map<String, dynamic>.from(doc.data()))
            .toList(),
      );
      totalWorkedMinutes =
          ShiftSessionAggregator.workedMinutesCeil(aggregateResult);

      // If shift end time has passed and shift is still active/scheduled, check if it should be completed
      if (shift.shiftEnd.isBefore(now) &&
          (shift.status == ShiftStatus.active ||
              shift.status == ShiftStatus.scheduled)) {
        // Determine new status based on worked time
        final scheduledMinutes = shift.scheduledDurationMinutes;
        final toleranceMinutes = 1; // Same tolerance as Cloud Function

        String newStatus;
        String completionState;

        if ((!hasClockIn && !aggregateResult.hasForm) ||
            totalWorkedMinutes == 0) {
          newStatus = 'missed';
          completionState = 'none';
        } else if (totalWorkedMinutes + toleranceMinutes >= scheduledMinutes) {
          newStatus = 'fullyCompleted';
          completionState = 'full';
        } else {
          newStatus = 'partiallyCompleted';
          completionState = 'partial';
        }

        // Update status and worked minutes
        updateData['status'] = newStatus;
        updateData['completion_state'] = completionState;
        updateData['worked_minutes'] = totalWorkedMinutes;
        updateData['last_modified'] = Timestamp.fromDate(now);

        // If shift was active but should be completed, ensure clock_out_time is set
        if (shift.status == ShiftStatus.active && shift.clockOutTime == null) {
          updateData['clock_out_time'] = Timestamp.fromDate(shift.shiftEnd);
        }

        AppLogger.info(
            'ShiftService: Auto-updating shift ${shift.id} status to $newStatus (worked: $totalWorkedMinutes min, scheduled: $scheduledMinutes min)');
      }

      // Commit timesheet payment updates
      if (hasTimesheetUpdates) {
        await batch.commit();
        AppLogger.info(
            'ShiftService: Committed timesheet payment recalculations');
      }

      _removeSubjectFieldsForLeaderShift(normalizedShift, updateData);
      if (normalizedShift.templateId != null ||
          normalizedShift.generatedFromTemplate) {
        updateData['admin_modified'] = true;
        updateData['admin_modified_at'] = FieldValue.serverTimestamp();
      }
      await _shiftsCollection.doc(shift.id).update(updateData);
      AppLogger.debug('Shift updated directly (quick edit)');
    } catch (e) {
      if (e is ShiftGuardrailException) rethrow;
      AppLogger.error('Error updating shift directly: $e');
      throw Exception('Failed to update shift');
    }
  }

  static void _removeSubjectFieldsForLeaderShift(
    TeachingShift shift,
    Map<String, dynamic> data,
  ) {
    if (shift.category == ShiftCategory.teaching) return;
    data
      ..['subject'] = FieldValue.delete()
      ..['subject_id'] = FieldValue.delete()
      ..['subject_display_name'] = FieldValue.delete();
  }

  /// Duplicate a shift with new date/time
  static Future<String> duplicateShift(
    TeachingShift originalShift, {
    DateTime? newDate,
    TimeOfDay? newStartTime,
    TimeOfDay? newEndTime,
  }) async {
    try {
      // Calculate new times
      final baseDate =
          newDate ?? originalShift.shiftStart.add(const Duration(days: 1));
      final startTime =
          newStartTime ?? TimeOfDay.fromDateTime(originalShift.shiftStart);
      final endTime =
          newEndTime ?? TimeOfDay.fromDateTime(originalShift.shiftEnd);

      final newStart = DateTime(
        baseDate.year,
        baseDate.month,
        baseDate.day,
        startTime.hour,
        startTime.minute,
      );
      final newEnd = DateTime(
        baseDate.year,
        baseDate.month,
        baseDate.day,
        endTime.hour,
        endTime.minute,
      );

      // Create new shift with same details but new times
      final newShiftId = await createShift(
        teacherId: originalShift.teacherId,
        studentIds: originalShift.studentIds,
        studentNames: originalShift.studentNames,
        shiftStart: newStart,
        shiftEnd: newEnd,
        adminTimezone: originalShift.adminTimezone,
        subject: originalShift.subject,
        subjectId: originalShift.subjectId,
        subjectDisplayName: originalShift.subjectDisplayName,
        customName: originalShift.customName,
        notes: originalShift.notes,
        recurrence: RecurrencePattern.none, // Don't duplicate recurrence
        category: originalShift.category,
        leaderRole: originalShift.leaderRole,
      );

      AppLogger.debug('Duplicated shift ${originalShift.id} -> $newShiftId');
      return newShiftId;
    } catch (e) {
      AppLogger.error('Error duplicating shift: $e');
      throw Exception('Failed to duplicate shift');
    }
  }

  /// Duplicate all shifts from one week to another
  static Future<int> duplicateWeek(
      DateTime sourceWeekStart, DateTime targetWeekStart,
      {String? teacherId}) async {
    try {
      // Get all shifts from source week
      final sourceWeekEnd = sourceWeekStart.add(const Duration(days: 7));

      Query query = _shiftsCollection
          .where('shift_start',
              isGreaterThanOrEqualTo: Timestamp.fromDate(sourceWeekStart))
          .where('shift_start', isLessThan: Timestamp.fromDate(sourceWeekEnd));

      if (teacherId != null) {
        query = query.where('teacher_id', isEqualTo: teacherId);
      }

      final snapshot = await query.get();
      final shifts =
          snapshot.docs.map((doc) => TeachingShift.fromFirestore(doc)).toList();

      int duplicatedCount = 0;
      final dayDifference = targetWeekStart.difference(sourceWeekStart).inDays;

      for (final shift in shifts) {
        final newDate = shift.shiftStart.add(Duration(days: dayDifference));
        await duplicateShift(shift, newDate: newDate);
        duplicatedCount++;
      }

      AppLogger.debug(
          'Duplicated $duplicatedCount shifts from week ${sourceWeekStart.toIso8601String()} to ${targetWeekStart.toIso8601String()}');
      return duplicatedCount;
    } catch (e) {
      AppLogger.error('Error duplicating week: $e');
      throw Exception('Failed to duplicate week');
    }
  }

  /// Clock in to a shift.
  ///
  /// Validations:
  /// 1. Shift exists and belongs to the teacher.
  /// 2. Current time is within the allowed clock-in window (e.g., 15 mins before/after).
  /// 3. Teacher does not have another *active* and *clocked-in* session.
  ///
  /// Updates:
  /// - Sets `status` to `active`.
  /// - Sets `clock_in_time` (if not already set).
  /// - Clears `clock_out_time`.
  static Future<bool> clockIn(String teacherId, String shiftId,
      {String? platform}) async {
    try {
      AppLogger.debug(
          'ShiftService: Attempting clock-in for teacher $teacherId, shift $shiftId');

      final doc = await _shiftsCollection.doc(shiftId).get();
      if (!doc.exists) {
        AppLogger.debug('ShiftService: ❌ Shift not found: $shiftId');
        return false;
      }

      AppLogger.debug('ShiftService: ✅ Shift document found');
      final shift = TeachingShift.fromFirestore(doc);

      // Validation checks
      if (shift.teacherId != teacherId) {
        AppLogger.debug(
            'ShiftService: ❌ Teacher ID mismatch: expected ${shift.teacherId}, got $teacherId');
        return false;
      }

      AppLogger.debug('ShiftService: ✅ Teacher ID matches');

      // Allow clock-in if within time window (15 min before to 15 min after shift)
      AppLogger.debug('ShiftService: Checking clock-in window...');
      AppLogger.debug('ShiftService: shift.canClockIn = ${shift.canClockIn}');
      if (!shift.canClockIn) {
        AppLogger.debug('ShiftService: ❌ Clock-in window not available');
        AppLogger.debug('ShiftService: Current time: ${DateTime.now()}');
        AppLogger.debug('ShiftService: Shift start: ${shift.shiftStart}');
        AppLogger.debug('ShiftService: Shift end: ${shift.shiftEnd}');
        return false;
      }

      AppLogger.debug('ShiftService: ✅ Clock-in window is available');

      // Allow multiple clock-ins within the same shift window
      // Remove status and isClockedIn checks to enable multiple entries

      // Check if teacher has any OTHER ongoing sessions (not just "active" status)
      // We only block if the teacher is actually clocked in to another shift.
      AppLogger.debug('ShiftService: Checking for other ongoing sessions...');
      final activeShiftsSnapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .where('status', isEqualTo: 'active')
          .get();

      // Convert to TeachingShift models and keep only those that represent an
      // actual open session (isClockedIn) and are not merely awaiting auto-logout.
      final otherOngoingSessions = activeShiftsSnapshot.docs
          .where((doc) => doc.id != shiftId) // exclude the target shift
          .map((doc) => TeachingShift.fromFirestore(doc))
          .where((s) => s.isClockedIn && !s.needsAutoLogout)
          .toList();

      AppLogger.debug(
          'ShiftService: Found ${activeShiftsSnapshot.docs.length} total active-status shifts');
      AppLogger.debug(
          'ShiftService: Found ${otherOngoingSessions.length} other ongoing sessions that block clock-in');

      if (otherOngoingSessions.isNotEmpty) {
        AppLogger.debug('ShiftService: ❌ Teacher has another ongoing session');
        for (var otherShift in otherOngoingSessions) {
          AppLogger.debug(
              'ShiftService: Blocking due to shift: ${otherShift.id}');
        }
        return false;
      }

      AppLogger.debug('ShiftService: ✅ No conflicting active shifts');

      // Perform clock-in
      final now = DateTime.now();
      AppLogger.debug('ShiftService: Performing clock-in update...');

      // Update shift with clock-in time and set status to active
      final updateData = <String, dynamic>{
        'last_modified': Timestamp.fromDate(now),
        'status': ShiftStatus.active.name, // Always set to active on clock-in
        'clock_out_time': null, // Clear any previous clock-out time
      };

      // Set clock_in_time on first clock-in or when re-activating a completed shift
      if (shift.status != ShiftStatus.active || shift.clockInTime == null) {
        AppLogger.debug(
            'ShiftService: Setting shift status to active (clock-in)');
        updateData['clock_in_time'] = Timestamp.fromDate(now);
      } else {
        AppLogger.debug(
            'ShiftService: Re-activating shift (subsequent session)');
      }

      // Store platform information if provided
      if (platform != null) {
        updateData['last_clock_in_platform'] = platform;
        AppLogger.debug('ShiftService: Recording clock-in platform: $platform');
      }

      await _shiftsCollection.doc(shiftId).update(updateData);

      AppLogger.error('ShiftService: ✅ Clock-in successful at $now');
      return true;
    } catch (e) {
      AppLogger.error('ShiftService: ❌ Exception during clock-in: $e');
      return false;
    }
  }

  /// Clock out from a shift.
  ///
  /// Updates:
  /// - Sets `clock_out_time` to now.
  /// - Updates `last_modified`.
  ///
  /// Note: The actual timesheet entry calculation is handled by [ShiftTimesheetService].
  /// This method primarily updates the shift status to allow the teacher to start new shifts.
  static Future<bool> clockOut(String teacherId, String shiftId) async {
    try {
      AppLogger.debug(
          'ShiftService: Attempting clock-out for teacher $teacherId, shift $shiftId');

      final doc = await _shiftsCollection.doc(shiftId).get();
      if (!doc.exists) {
        AppLogger.debug('Shift not found: $shiftId');
        return false;
      }

      final shift = TeachingShift.fromFirestore(doc);

      // Validation checks
      if (shift.teacherId != teacherId) {
        AppLogger.debug(
            'Teacher ID mismatch: expected ${shift.teacherId}, got $teacherId');
        return false;
      }

      // No need to check isClockedIn here, as the timesheet service handles this.
      // This allows multiple clock-outs as long as there's an open timesheet entry.

      // Perform clock-out
      final now = DateTime.now();

      // Mark shift as completed when clocking out to allow immediate clock-in to other shifts
      // This prevents the issue where teachers can't clock in to their next class
      // because the previous shift is still marked as "active"
      await _shiftsCollection.doc(shiftId).update({
        'last_modified': Timestamp.fromDate(now),
        'clock_out_time': Timestamp.fromDate(now),
      });

      AppLogger.error('Clock-out successful at $now');
      return true;
    } catch (e) {
      AppLogger.error('Error during clock-out: $e');
      return false;
    }
  }

  /// Check if teacher can clock in to a shift
  static Future<bool> canTeacherClockIn(
      String teacherId, String shiftId) async {
    try {
      final doc = await _shiftsCollection.doc(shiftId).get();
      if (!doc.exists) return false;

      final shift = TeachingShift.fromFirestore(doc);

      // Check if it's the right teacher
      if (shift.teacherId != teacherId) return false;

      // Check if within clock-in window and not already clocked in
      return shift.canClockIn &&
          shift.status == ShiftStatus.scheduled &&
          !shift.isClockedIn;
    } catch (e) {
      AppLogger.error('Error checking clock-in eligibility: $e');
      return false;
    }
  }

  /// Auto-logout expired shifts (for teachers who didn't clock out)
  static Future<void> autoLogoutExpiredShifts() async {
    try {
      final snapshot =
          await _shiftsCollection.where('status', isEqualTo: 'active').get();

      int expiredCount = 0;

      for (final doc in snapshot.docs) {
        final shift = TeachingShift.fromFirestore(doc);

        if (shift.needsAutoLogout) {
          try {
            await _scheduleShiftLifecycleTasks(shift);
            expiredCount++;
            AppLogger.error(
                'Auto-logout lifecycle sync requested for shift ${shift.id} (clock-in at ${shift.clockInTime})');
          } catch (e) {
            AppLogger.error(
                'ShiftService: Error scheduling lifecycle sync for expired shift ${shift.id}: $e');
          }
        }
      }

      AppLogger.error('Auto-logout processed $expiredCount expired shifts');
    } catch (e) {
      AppLogger.error('Error auto-logging out expired shifts: $e');
    }
  }

  /// Get shifts that need auto-logout (for monitoring)
  static Future<List<TeachingShift>> getShiftsNeedingAutoLogout() async {
    try {
      final snapshot =
          await _shiftsCollection.where('status', isEqualTo: 'active').get();

      final shifts = snapshot.docs
          .map((doc) => TeachingShift.fromFirestore(doc))
          .where((shift) => shift.needsAutoLogout)
          .toList();

      return shifts;
    } catch (e) {
      AppLogger.error('Error getting shifts needing auto-logout: $e');
      return [];
    }
  }

  /// Get available leaders (admins and admin-teachers) for leader shift assignment.
  ///
  /// Returns users where user_type == 'admin' OR (user_type == 'teacher' AND is_admin_teacher == true)
  static Future<List<Employee>> getAvailableLeaders() async {
    try {
      AppLogger.debug('ShiftService: Querying for leaders...');

      // Query for admins
      final adminSnapshot = await _firestore
          .collection('users')
          .where('user_type', isEqualTo: 'admin')
          .where('is_active', isEqualTo: true)
          .get();

      // Query for super admins
      final superAdminSnapshot = await _firestore
          .collection('users')
          .where('user_type', isEqualTo: 'super_admin')
          .where('is_active', isEqualTo: true)
          .get();

      // Query for admin-teachers
      final adminTeacherSnapshot = await _firestore
          .collection('users')
          .where('user_type', isEqualTo: 'teacher')
          .where('is_admin_teacher', isEqualTo: true)
          .where('is_active', isEqualTo: true)
          .get();

      // Combine admin and admin-teacher snapshots
      final allDocs = [
        ...adminSnapshot.docs,
        ...superAdminSnapshot.docs,
        ...adminTeacherSnapshot.docs,
      ];

      // Use the same mapping method as getAvailableTeachers
      final leaders = allDocs.map((doc) {
        final data = doc.data();
        final userType = data['user_type'] ?? '';

        String dateAdded = '';
        if (data['date_added'] != null) {
          if (data['date_added'] is Timestamp) {
            dateAdded = (data['date_added'] as Timestamp).toDate().toString();
          } else if (data['date_added'] is String) {
            dateAdded = data['date_added'] as String;
          }
        }

        String lastLogin = '';
        if (data['last_login'] != null) {
          if (data['last_login'] is Timestamp) {
            lastLogin = (data['last_login'] as Timestamp).toDate().toString();
          } else if (data['last_login'] is String) {
            lastLogin = data['last_login'] as String;
          }
        }

        // Format employment start date
        String employmentStartDate = '';
        if (data['employment_start_date'] != null) {
          if (data['employment_start_date'] is Timestamp) {
            employmentStartDate = (data['employment_start_date'] as Timestamp)
                .toDate()
                .toString();
          } else if (data['employment_start_date'] is String) {
            employmentStartDate = data['employment_start_date'] as String;
          }
        }

        // Get kiosk code
        String kioskCode = data['kiosk_code'] ?? '';
        if (userType == 'student' && kioskCode.isEmpty) {
          kioskCode = doc.id; // Use document ID as student ID
        }

        return Employee(
          firstName: data['first_name'] ?? '',
          lastName: data['last_name'] ?? '',
          email: data['e-mail'] ?? data['email'] ?? '',
          countryCode: data['country_code'] ?? '',
          mobilePhone: data['mobile_phone'] ?? data['phone_number'] ?? '',
          userType: userType,
          title: data['title'] ?? '',
          employmentStartDate: employmentStartDate,
          kioskCode: kioskCode,
          dateAdded: dateAdded,
          lastLogin: lastLogin,
          documentId: doc.id,
          isAdminTeacher: data['is_admin_teacher'] == true,
          isActive: data['is_active'] ?? true,
        );
      }).toList();

      AppLogger.debug('ShiftService: Found ${leaders.length} leaders');
      return Future.value(leaders);
    } catch (e) {
      AppLogger.error('ShiftService: Error getting available leaders: $e');
      return [];
    }
  }

  /// Get available teachers for shift assignment.
  ///
  /// Includes users whose primary role is 'teacher' as well as users who have
  /// 'teacher' in their secondary_roles array (dual-role users).
  static Future<List<Employee>> getAvailableTeachers() async {
    List<Employee> primaryTeachers = [];
    List<Employee> secondaryTeachers = [];

    // --- Primary teachers (user_type == 'teacher') ---
    try {
      final snapshot = await _firestore
          .collection('users')
          .where('user_type', isEqualTo: 'teacher')
          .where('is_active', isEqualTo: true)
          .get();
      primaryTeachers = EmployeeDataSource.mapSnapshotToEmployeeList(snapshot);
      if (primaryTeachers.isEmpty) {
        final retry = await _firestore
            .collection('users')
            .where('user_type', isEqualTo: 'teacher')
            .get();
        primaryTeachers = EmployeeDataSource.mapSnapshotToEmployeeList(retry);
      }
    } catch (e) {
      AppLogger.error('ShiftService: Error querying primary teachers: $e');
    }

    // --- Secondary-role teachers (secondary_roles array-contains 'teacher') ---
    try {
      final snapshot = await _firestore
          .collection('users')
          .where('secondary_roles', arrayContains: 'teacher')
          .where('is_active', isEqualTo: true)
          .get();
      secondaryTeachers =
          EmployeeDataSource.mapSnapshotToEmployeeList(snapshot);
    } catch (e) {
      // Composite index may not exist yet — fall back to unfiltered + in-memory filter
      AppLogger.debug(
          'ShiftService: secondary_roles+is_active index missing for teachers, using fallback: $e');
      try {
        final snapshot = await _firestore
            .collection('users')
            .where('secondary_roles', arrayContains: 'teacher')
            .get();
        final all = EmployeeDataSource.mapSnapshotToEmployeeList(snapshot);
        secondaryTeachers = all.where((emp) => emp.isActive).toList();
      } catch (e2) {
        AppLogger.error(
            'ShiftService: Fallback secondary teachers query failed: $e2');
      }
    }

    // Merge and deduplicate by document ID
    final seen = <String>{};
    final allTeachers = <Employee>[];
    for (final emp in [...primaryTeachers, ...secondaryTeachers]) {
      if (seen.add(emp.documentId)) allTeachers.add(emp);
    }

    AppLogger.debug(
        'ShiftService: Teachers: ${allTeachers.length} total (${primaryTeachers.length} primary + ${secondaryTeachers.length} secondary)');
    return allTeachers;
  }

  /// Get available students for shift assignment.
  ///
  /// Includes users whose primary role is 'student' as well as users who have
  /// 'student' in their secondary_roles array (dual-role users).
  static Future<List<Employee>> getAvailableStudents() async {
    List<Employee> primaryStudents = [];
    List<Employee> secondaryStudents = [];

    // --- Primary students (user_type == 'student') ---
    try {
      final snapshot = await _firestore
          .collection('users')
          .where('user_type', isEqualTo: 'student')
          .where('is_active', isEqualTo: true)
          .get();
      primaryStudents = EmployeeDataSource.mapSnapshotToEmployeeList(snapshot);
      if (primaryStudents.isEmpty) {
        final retry = await _firestore
            .collection('users')
            .where('user_type', isEqualTo: 'student')
            .get();
        primaryStudents = EmployeeDataSource.mapSnapshotToEmployeeList(retry);
      }
    } catch (e) {
      AppLogger.error('ShiftService: Error querying primary students: $e');
    }

    // --- Secondary-role students (secondary_roles array-contains 'student') ---
    try {
      final snapshot = await _firestore
          .collection('users')
          .where('secondary_roles', arrayContains: 'student')
          .where('is_active', isEqualTo: true)
          .get();
      secondaryStudents =
          EmployeeDataSource.mapSnapshotToEmployeeList(snapshot);
    } catch (e) {
      // Composite index may not exist yet — fall back to unfiltered + in-memory filter
      AppLogger.debug(
          'ShiftService: secondary_roles+is_active index missing for students, using fallback: $e');
      try {
        final snapshot = await _firestore
            .collection('users')
            .where('secondary_roles', arrayContains: 'student')
            .get();
        final all = EmployeeDataSource.mapSnapshotToEmployeeList(snapshot);
        secondaryStudents = all.where((emp) => emp.isActive).toList();
      } catch (e2) {
        AppLogger.error(
            'ShiftService: Fallback secondary students query failed: $e2');
      }
    }

    // Merge and deduplicate by document ID
    final seen = <String>{};
    final allStudents = <Employee>[];
    for (final emp in [...primaryStudents, ...secondaryStudents]) {
      if (seen.add(emp.documentId)) allStudents.add(emp);
    }

    AppLogger.debug(
        'ShiftService: Students: ${allStudents.length} total (${primaryStudents.length} primary + ${secondaryStudents.length} secondary)');
    return allStudents;
  }

  /// Convert shift time to teacher's timezone
  static DateTime convertToTeacherTimezone(
    DateTime adminTime,
    String teacherTimezone,
  ) {
    // For now, this is a simplified conversion
    // In production, you'd use a proper timezone library like timezone

    // Common timezone offsets (simplified)
    final timezoneOffsets = {
      'UTC': 0,
      'EST': -5, // Eastern Standard Time
      'PST': -8, // Pacific Standard Time
      'AST': 3, // Saudi Arabia Standard Time
      'GMT': 0, // Greenwich Mean Time
      'CET': 1, // Central European Time
    };

    final offset = timezoneOffsets[teacherTimezone] ?? 0;
    return adminTime.add(Duration(hours: offset));
  }

  /// Get shift statistics (admin view - all shifts)
  static Future<Map<String, dynamic>> getShiftStatistics() async {
    try {
      final snapshot = await _shiftsCollection.get();
      final shifts =
          snapshot.docs.map((doc) => TeachingShift.fromFirestore(doc)).toList();

      final now = DateTime.now();
      final today = DateTime(now.year, now.month, now.day);
      final tomorrow = today.add(const Duration(days: 1));

      return {
        'total_shifts': shifts.length,
        'scheduled_shifts':
            shifts.where((s) => s.status == ShiftStatus.scheduled).length,
        'active_shifts':
            shifts.where((s) => s.status == ShiftStatus.active).length,
        'completed_shifts': shifts
            .where((s) =>
                s.status == ShiftStatus.completed ||
                s.status == ShiftStatus.partiallyCompleted ||
                s.status == ShiftStatus.fullyCompleted)
            .length,
        'missed_shifts':
            shifts.where((s) => s.status == ShiftStatus.missed).length,
        'today_shifts': shifts
            .where((s) =>
                s.shiftStart.isAfter(today) && s.shiftStart.isBefore(tomorrow))
            .length,
        'upcoming_shifts': shifts
            .where((s) =>
                s.shiftStart.isAfter(now) && s.status == ShiftStatus.scheduled)
            .length,
      };
    } catch (e) {
      AppLogger.error('Error getting shift statistics: $e');
      return {};
    }
  }

  /// Get shift statistics for a specific teacher
  static Future<Map<String, dynamic>> getTeacherShiftStatistics(
      String teacherId) async {
    try {
      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .get();
      final shifts =
          snapshot.docs.map((doc) => TeachingShift.fromFirestore(doc)).toList();

      final now = DateTime.now();
      final today = DateTime(now.year, now.month, now.day);
      final tomorrow = today.add(const Duration(days: 1));

      return {
        'total_shifts': shifts.length,
        'scheduled_shifts':
            shifts.where((s) => s.status == ShiftStatus.scheduled).length,
        'active_shifts':
            shifts.where((s) => s.status == ShiftStatus.active).length,
        'completed_shifts': shifts
            .where((s) =>
                s.status == ShiftStatus.completed ||
                s.status == ShiftStatus.partiallyCompleted ||
                s.status == ShiftStatus.fullyCompleted)
            .length,
        'missed_shifts':
            shifts.where((s) => s.status == ShiftStatus.missed).length,
        'today_shifts': shifts
            .where((s) =>
                s.shiftStart.isAfter(today) && s.shiftStart.isBefore(tomorrow))
            .length,
        'upcoming_shifts': shifts
            .where((s) =>
                s.shiftStart.isAfter(now) && s.status == ShiftStatus.scheduled)
            .length,
      };
    } catch (e) {
      AppLogger.error('Error getting teacher shift statistics: $e');
      return {};
    }
  }

  /// Get all shifts for a specific teacher with timezone conversion
  static Future<List<TeachingShift>> getShiftsForTeacher(
    String teacherId, {
    String? teacherTimezone,
    int? limitDays,
  }) async {
    try {
      AppLogger.debug('ShiftService: Getting shifts for teacher $teacherId');

      // Temporarily remove orderBy to avoid index requirement
      var query = _shiftsCollection.where('teacher_id', isEqualTo: teacherId);

      // Optionally limit to upcoming shifts within X days
      if (limitDays != null) {
        final futureLimit = DateTime.now().add(Duration(days: limitDays));
        query = query.where('shift_start',
            isLessThan: Timestamp.fromDate(futureLimit));
      }

      final snapshot = await query.get();
      AppLogger.debug(
          'ShiftService: Found ${snapshot.docs.length} shifts for teacher');

      // Debug: Print ALL shift documents for this teacher
      if (snapshot.docs.isNotEmpty) {
        AppLogger.debug(
            'ShiftService: All ${snapshot.docs.length} shifts for teacher $teacherId:');
        for (int i = 0; i < snapshot.docs.length; i++) {
          final doc = snapshot.docs[i];
          final data = doc.data() as Map<String, dynamic>;
          AppLogger.debug('  ${i + 1}. Shift ID: ${doc.id}');
          AppLogger.debug('     Teacher ID: ${data['teacher_id']}');
          AppLogger.debug('     Name: ${data['auto_generated_name']}');
          AppLogger.debug('     Subject: ${data['subject']}');
          AppLogger.debug('     Date: ${data['shift_start']}');
          AppLogger.debug('     Recurrence: ${data['recurrence']}');
          AppLogger.info('     Created: ${data['created_at']}');
          AppLogger.debug('');
        }

        // Check for duplicates
        final duplicateNames = <String, int>{};
        for (var doc in snapshot.docs) {
          final data = doc.data() as Map<String, dynamic>;
          final name = data['auto_generated_name'] as String? ?? 'Unknown';
          duplicateNames[name] = (duplicateNames[name] ?? 0) + 1;
        }

        AppLogger.debug('ShiftService: Duplicate analysis:');
        duplicateNames.forEach((name, count) {
          if (count > 1) {
            AppLogger.debug('  - "$name" appears $count times');
          }
        });
      } else {
        AppLogger.debug(
            'ShiftService: No shifts found for teacher_id: $teacherId');
      }

      final shifts =
          snapshot.docs.map((doc) => TeachingShift.fromFirestore(doc)).toList();

      // Sort by shift_start since we can't use orderBy in query without index
      shifts.sort((a, b) => a.shiftStart.compareTo(b.shiftStart));

      // Convert to teacher's timezone if specified
      if (teacherTimezone != null) {
        // Note: In a real app, you'd use a proper timezone library like timezone
        // For now, we'll just note the timezone in the shift object
        return shifts
            .map((shift) => shift.copyWith(
                  teacherTimezone: teacherTimezone,
                ))
            .toList();
      }

      return shifts;
    } catch (e) {
      AppLogger.error('Error getting shifts for teacher: $e');
      return [];
    }
  }

  /// Get upcoming shifts for teacher (next 7 days)
  static Future<List<TeachingShift>> getUpcomingShiftsForTeacher(
    String teacherId, {
    String? teacherTimezone,
  }) async {
    return getShiftsForTeacher(
      teacherId,
      teacherTimezone: teacherTimezone,
      limitDays: 7,
    );
  }

  /// Check if teacher has any active shifts right now
  static Future<bool> hasActiveShift(String teacherId) async {
    try {
      final activeShift = await getCurrentActiveShift(teacherId);
      return activeShift != null;
    } catch (e) {
      AppLogger.error('Error checking active shift: $e');
      return false;
    }
  }

  /// Clean up duplicate shifts for a teacher (EMERGENCY FUNCTION)
  static Future<void> cleanupDuplicateShifts(String teacherId) async {
    try {
      AppLogger.debug('ShiftService: Starting cleanup for teacher $teacherId');

      final snapshot = await _shiftsCollection
          .where('teacher_id', isEqualTo: teacherId)
          .get();

      AppLogger.debug(
          'ShiftService: Found ${snapshot.docs.length} total shifts');

      // Group by auto_generated_name and date
      final shiftGroups = <String, List<QueryDocumentSnapshot>>{};

      for (var doc in snapshot.docs) {
        final data = doc.data() as Map<String, dynamic>;
        final name = data['auto_generated_name'] as String? ?? 'Unknown';
        final date = (data['shift_start'] as Timestamp?)?.toDate();
        final key = '$name-${date?.day}/${date?.month}/${date?.year}';

        if (!shiftGroups.containsKey(key)) {
          shiftGroups[key] = [];
        }
        shiftGroups[key]!.add(doc);
      }

      // Delete duplicates (keep only the first one of each group)
      int deletedCount = 0;
      final batch = _firestore.batch();

      for (var group in shiftGroups.values) {
        if (group.length > 1) {
          AppLogger.debug('Found ${group.length} duplicates of same shift');
          // Keep the first one, delete the rest
          for (int i = 1; i < group.length; i++) {
            batch.delete(group[i].reference);
            deletedCount++;
          }
        }
      }

      if (deletedCount > 0) {
        await batch.commit();
        AppLogger.error('ShiftService: Deleted $deletedCount duplicate shifts');
      } else {
        AppLogger.error('ShiftService: No duplicates found to clean up');
      }
    } catch (e) {
      AppLogger.error('Error cleaning up duplicate shifts: $e');
      throw Exception('Failed to cleanup duplicate shifts');
    }
  }

  /// Adjust all future/scheduled shifts by the specified number of hours.
  ///
  /// This is a utility for bulk-updating shift times, typically used for
  /// Daylight Saving Time (DST) adjustments.
  ///
  /// @param adjustmentHours: Positive to add hours, negative to subtract hours
  /// @param onlyFutureShifts: If true, only adjusts shifts that haven't started yet
  static Future<Map<String, dynamic>> adjustAllShiftTimes({
    required int adjustmentHours,
    bool onlyFutureShifts = true,
    String? adminUserId,
  }) async {
    try {
      AppLogger.debug(
          'ShiftService: Starting DST adjustment of $adjustmentHours hour(s)');

      final now = DateTime.now().toUtc();
      int totalShifts = 0;
      int adjustedShifts = 0;
      int skippedShifts = 0;
      List<String> errors = [];

      // Build query based on parameters
      Query query = _shiftsCollection;

      if (onlyFutureShifts) {
        // Only get shifts that haven't started yet
        query =
            query.where('shift_start', isGreaterThan: Timestamp.fromDate(now));
      }

      // Only get scheduled shifts (not completed, cancelled, or missed)
      query = query.where('status', isEqualTo: 'scheduled');

      final snapshot = await query.get();
      totalShifts = snapshot.docs.length;

      AppLogger.debug(
          'ShiftService: Found $totalShifts shifts to potentially adjust');

      if (totalShifts == 0) {
        return {
          'success': true,
          'totalShifts': 0,
          'adjustedShifts': 0,
          'skippedShifts': 0,
          'message': 'No eligible shifts found for DST adjustment',
        };
      }

      // Process shifts in batches to avoid timeout
      const batchSize = 500;
      WriteBatch batch = _firestore.batch();
      int batchCount = 0;

      for (var doc in snapshot.docs) {
        try {
          final shift = TeachingShift.fromFirestore(doc);

          // Skip if shift is not scheduled
          if (shift.status != ShiftStatus.scheduled) {
            skippedShifts++;
            AppLogger.debug('Skipping non-scheduled shift: ${shift.id}');
            continue;
          }

          // Skip if shift has already been clocked in
          if (shift.clockInTime != null) {
            skippedShifts++;
            AppLogger.debug('Skipping clocked-in shift: ${shift.id}');
            continue;
          }

          // Adjust the shift times
          final adjustedStartTime =
              shift.shiftStart.add(Duration(hours: adjustmentHours));
          final adjustedEndTime =
              shift.shiftEnd.add(Duration(hours: adjustmentHours));

          // Update the document
          batch.update(doc.reference, {
            'shift_start': Timestamp.fromDate(adjustedStartTime),
            'shift_end': Timestamp.fromDate(adjustedEndTime),
            'last_modified': Timestamp.now(),
            'dst_adjustment_applied': true,
            'dst_adjustment_hours': adjustmentHours,
            'dst_adjustment_date': Timestamp.now(),
            'dst_adjusted_by': adminUserId ?? 'system',
          });

          adjustedShifts++;
          batchCount++;

          // Commit batch if it reaches the limit
          if (batchCount >= batchSize) {
            await batch.commit();
            batch = _firestore.batch();
            batchCount = 0;
            AppLogger.debug(
                'ShiftService: Committed batch of $batchSize shifts');
          }
        } catch (e) {
          AppLogger.error('Error processing shift ${doc.id}: $e');
          errors.add('Shift ${doc.id}: $e');
          skippedShifts++;
        }
      }

      // Commit remaining batch
      if (batchCount > 0) {
        await batch.commit();
        AppLogger.debug(
            'ShiftService: Committed final batch of $batchCount shifts');
      }

      final message = adjustmentHours > 0
          ? 'Added $adjustmentHours hour(s) to $adjustedShifts shifts'
          : 'Subtracted ${-adjustmentHours} hour(s) from $adjustedShifts shifts';

      AppLogger.error('ShiftService: DST adjustment complete. $message');

      return {
        'success': errors.isEmpty,
        'totalShifts': totalShifts,
        'adjustedShifts': adjustedShifts,
        'skippedShifts': skippedShifts,
        'errors': errors,
        'message': message,
      };
    } catch (e) {
      AppLogger.error('ShiftService: Error during DST adjustment: $e');
      throw Exception('Failed to adjust shift times: $e');
    }
  }

  /// Analyze shifts for negative duration (Debug Tool)
  static Future<void> analyzeNegativeShifts() async {
    try {
      AppLogger.info('🔎 Starting analysis of negative shift durations...');
      final snapshot = await _shiftsCollection.get();
      int totalShifts = snapshot.docs.length;
      int negativeShifts = 0;

      AppLogger.info('Found $totalShifts total shifts. Scanning...');

      for (var doc in snapshot.docs) {
        final shift = TeachingShift.fromFirestore(doc);
        // Check if end is before start (negative duration)
        if (shift.shiftEnd.isBefore(shift.shiftStart)) {
          negativeShifts++;
          final durationMinutes =
              shift.shiftEnd.difference(shift.shiftStart).inMinutes;
          final durationHours = durationMinutes / 60.0;

          AppLogger.error('''
❌ Found Negative Shift:
   ID: ${shift.id}
   Teacher: ${shift.teacherName}
   Start: ${shift.shiftStart} (UTC)
   End:   ${shift.shiftEnd} (UTC)
   Duration: ${durationHours.toStringAsFixed(2)} hours
   Recurrence: ${shift.recurrence}
   Created At: ${shift.createdAt}
          ''');
        }
      }

      AppLogger.info(
          '✅ Analysis complete. Found $negativeShifts shifts with negative duration out of $totalShifts.');
    } catch (e) {
      AppLogger.error('Error analyzing shifts: $e');
    }
  }
}

/// A class that already started can't be deleted.
class PastShiftDeleteRefused implements Exception {
  const PastShiftDeleteRefused();
  @override
  String toString() => 'PastShiftDeleteRefused';
}

/// A past class someone clocked in to can't be cancelled.
class PastShiftCancelRefused implements Exception {
  const PastShiftCancelRefused();
  @override
  String toString() => 'PastShiftCancelRefused';
}
