import 'dart:async';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl/intl.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import '../models/teaching_shift.dart';
import '../enums/shift_enums.dart';
import 'package:cloud_functions/cloud_functions.dart';
import '../services/pause_request_service.dart';
import '../services/pause_requests.dart';
import '../services/shift_service.dart';
import '../services/shift_trade_service.dart';
import '../services/shift_trading.dart';
import '../../time_clock/services/shift_timesheet_service.dart';
import '../../../core/services/teacher_metrics_service.dart';
import '../services/location_service.dart';
import '../services/shift_form_service.dart';
import '../../forms/services/form_template_service.dart';
import '../../../core/services/user_role_service.dart';
import '../../../core/utils/timezone_utils.dart';
import '../../../core/utils/app_logger.dart';
import '../../../core/utils/app_search.dart';
import '../../forms/screens/form_screen.dart';
import '../../time_clock/widgets/edit_timesheet_dialog.dart';
import 'pause_request_widgets.dart';
import 'report_schedule_issue_dialog.dart';
import 'reschedule_shift_dialog.dart';
import 'reschedule_request_dialog.dart';
import 'teacher_clash_widgets.dart';
import '../services/reschedule_request_service.dart';
import '../../../core/constants/audit_policy.dart';
import 'package:flutter/foundation.dart';
// Zoom imports removed - using LiveKit now
import '../../../core/services/class_video_service.dart';
import '../services/mobile_classes_access_service.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:alluwalacademyadmin/core/models/decision_audit_event.dart';
import 'package:alluwalacademyadmin/core/widgets/decision_history_card.dart';

class ShiftDetailsDialog extends StatefulWidget {
  final TeachingShift shift;
  final VoidCallback? onPublishShift;
  final VoidCallback? onClaimShift;
  final VoidCallback? onRefresh;

  const ShiftDetailsDialog({
    super.key,
    required this.shift,
    this.onPublishShift,
    this.onClaimShift,
    this.onRefresh,
  });

  @override
  State<ShiftDetailsDialog> createState() => _ShiftDetailsDialogState();
}

class _ShiftDetailsDialogState extends State<ShiftDetailsDialog> {
  bool _isLoading = true;
  bool _isClockingIn = false;
  bool _isClockingOut = false;
  bool _useTeacherTimeZone = true; // Time zone toggle for display
  Map<String, dynamic>? _timesheetEntry;
  Map<String, dynamic>? _formResponse;
  Map<String, dynamic>? _rescheduleRequest;
  Map<String, dynamic>? _modificationHistory;
  String _displayTimezone = 'UTC'; // For admin viewing modifications
  bool _isAdmin = false;
  bool?
      _recordingEnabledLocal; // Optimistic value for the admin recording toggle
  bool _recordingToggleBusy = false;
  bool _withdrawingOffer = false;

  // The teacher's own pause requests, when this class is theirs.
  List<PauseRequest> _pauseRequests = const [];
  bool _withdrawingPause = false;
  StreamSubscription<List<PauseRequest>>? _pauseSubscription;

  // Timer for live elapsed time display
  Timer? _elapsedTimer;
  String _elapsedTime = "00:00:00";
  DateTime? _clockInTime;

  // Mapping of long question IDs to simplified labels for the Readiness Form
  static const Map<String, String> _simplifiedLabels = {
    '1762629945642': 'Teacher Name',
    '1754405971187': 'Equipment Used',
    '1754406115874': 'Class Type',
    '1754406288023': 'Class Day',
    '1754406414139': 'Duration (Hrs)',
    '1754406457284': 'Present Students',
    '1754406487572': 'Absent Students',
    '1754406512129': 'Late Students',
    '1754406537658': 'Weekly Video Rec',
    '1754406625835': 'Punctuality',
    '1754406729715': 'Weekly Status',
    '1754406826688': 'Clock-In Status',
    '1754406914911': 'Clock-Out Status',
    '1754407016623': 'Monthly Bayana',
    '1754407079872': 'Off-Schedule?',
    '1754407111959': 'Off-Schedule Reason',
    '1754407141413': 'Missed Bayana',
    '1754407184691': 'Topics Taught',
    '1754407218568': 'Student Work',
    '1754407297953': 'Curriculum Used',
    '1754407417507': 'Coach Support',
    '1754407509366': 'Teacher\'s Note',
    '1756564707506': 'Class Category',
    '1764288691217': 'Zoom Host',
  };

  List<Map<String, dynamic>> _allTimesheetEntries = [];

  // For displaying issue reports
  List<Map<String, dynamic>> _issueReports = [];

  // Stream subscriptions for real-time updates
  StreamSubscription? _timesheetSubscription;
  StreamSubscription? _timesheetSubscriptionCamel;
  StreamSubscription? _shiftSubscription;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>?
      _formResponseDocSubscription;
  Timer? _timesheetMergeDebounce;

  // Cached shift data (for real-time status updates)
  TeachingShift? _liveShift;

  // Mobile class access permission (for teachers on native mobile)
  bool _canJoinFromMobile =
      true; // Default true, will be set false if teacher is blocked

  @override
  void initState() {
    super.initState();
    _liveShift = widget.shift;
    _recordingEnabledLocal = widget.shift.realtimeKitRecordingEnabled;
    _checkAdminStatus();
    _checkMobileClassAccess();
    _loadDetails();
    _setupRealtimeListeners();
    _watchPauseRequests();
  }

  /// Follows the teacher's own pause requests. The rules show a teacher only
  /// their own, so nothing is asked for on somebody else's class.
  void _watchPauseRequests() {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || uid != widget.shift.teacherId) return;
    _pauseSubscription = PauseRequestService.watchMine(uid).listen(
      (requests) {
        if (mounted) setState(() => _pauseRequests = requests);
      },
      onError: (Object e) {
        AppLogger.error('Error loading pause requests: $e');
      },
    );
  }

  Future<void> _checkAdminStatus() async {
    try {
      final isAdmin = await UserRoleService.isAdmin();
      if (mounted) {
        setState(() {
          _isAdmin = isAdmin;
        });
      }
    } catch (e) {
      AppLogger.error('Error checking admin status: $e');
    }
  }

  /// Check if the current user can join classes from native mobile app.
  /// Only applies to teachers on iOS/Android - web users and students always see the button.
  Future<void> _checkMobileClassAccess() async {
    // Only check on native mobile platforms
    final isNativeMobile = !kIsWeb &&
        (defaultTargetPlatform == TargetPlatform.android ||
            defaultTargetPlatform == TargetPlatform.iOS);

    if (!isNativeMobile) {
      // Web users always have access
      return;
    }

    final user = FirebaseAuth.instance.currentUser;
    if (user == null) return;

    final uid = user.uid;
    final shift = _liveShift ?? widget.shift;

    // Only restrict teachers (the shift owner), not students or admins
    final isTeacherForShift = uid == shift.teacherId;
    if (!isTeacherForShift) {
      // Students/admins can always see the join button
      return;
    }

    // Primary admins can always join
    try {
      final userData = await UserRoleService.getCurrentUserData();
      final primaryRole =
          (userData?['user_type'] as String?)?.trim().toLowerCase();
      final isPrimaryAdmin =
          primaryRole == 'admin' || primaryRole == 'super_admin';
      if (isPrimaryAdmin) return;
    } catch (_) {}

    // Check if this teacher is allowed to host from mobile
    try {
      final allowed = await MobileClassesAccessService.canTeacherHostFromMobile(
        uid: uid,
        email: user.email,
      );
      if (mounted) {
        setState(() {
          _canJoinFromMobile = allowed;
        });
      }
    } catch (e) {
      AppLogger.error('Error checking mobile class access: $e');
    }
  }

  @override
  void dispose() {
    _elapsedTimer?.cancel();
    _timesheetMergeDebounce?.cancel();
    _timesheetSubscription?.cancel();
    _timesheetSubscriptionCamel?.cancel();
    _shiftSubscription?.cancel();
    _formResponseDocSubscription?.cancel();
    _pauseSubscription?.cancel();
    super.dispose();
  }

  /// Setup real-time listeners for shift and timesheet changes
  void _setupRealtimeListeners() {
    void onTimesheetStreamError(Object e) {
      debugPrint("❌ Timesheet stream error: $e");
    }

    void scheduleMergedTimesheetReload() {
      _timesheetMergeDebounce?.cancel();
      _timesheetMergeDebounce = Timer(const Duration(milliseconds: 120), () {
        if (mounted) unawaited(_reloadMergedTimesheetsAndForm());
      });
    }

    _timesheetSubscription = FirebaseFirestore.instance
        .collection('timesheet_entries')
        .where('shift_id', isEqualTo: widget.shift.id)
        .where('teacher_id', isEqualTo: widget.shift.teacherId)
        .snapshots()
        .listen((_) => scheduleMergedTimesheetReload(),
            onError: onTimesheetStreamError);

    _timesheetSubscriptionCamel = FirebaseFirestore.instance
        .collection('timesheet_entries')
        .where('shiftId', isEqualTo: widget.shift.id)
        .where('teacherId', isEqualTo: widget.shift.teacherId)
        .snapshots()
        .listen((_) => scheduleMergedTimesheetReload(),
            onError: onTimesheetStreamError);

    _shiftSubscription = FirebaseFirestore.instance
        .collection('teaching_shifts')
        .doc(widget.shift.id)
        .snapshots()
        .listen((snapshot) {
      if (!mounted || !snapshot.exists) return;

      try {
        final updatedShift = TeachingShift.fromFirestore(snapshot);
        setState(() {
          _liveShift = updatedShift;
          _recordingEnabledLocal = updatedShift.realtimeKitRecordingEnabled;
        });
        debugPrint("🔄 Shift status updated: ${updatedShift.status}");
        unawaited(_resubscribeFormResponseStream());
      } catch (e) {
        debugPrint("❌ Shift stream parse error: $e");
      }
    }, onError: (e) {
      debugPrint("❌ Shift stream error: $e");
    });

    unawaited(_reloadMergedTimesheetsAndForm());
    unawaited(_resubscribeFormResponseStream());
  }

  /// Merge snake_case and camelCase `timesheet_entries` rows for this shift (same as initial load).
  Future<void> _reloadMergedTimesheetsAndForm() async {
    if (!mounted) return;
    try {
      final timesheetQueries = await Future.wait([
        FirebaseFirestore.instance
            .collection('timesheet_entries')
            .where('shift_id', isEqualTo: widget.shift.id)
            .where('teacher_id', isEqualTo: widget.shift.teacherId)
            .get(),
        FirebaseFirestore.instance
            .collection('timesheet_entries')
            .where('shiftId', isEqualTo: widget.shift.id)
            .where('teacherId', isEqualTo: widget.shift.teacherId)
            .get(),
      ]);

      final byId = <String, Map<String, dynamic>>{};
      for (final snap in timesheetQueries) {
        for (final doc in snap.docs) {
          final data = Map<String, dynamic>.from(doc.data());
          data['id'] = doc.id;
          byId[doc.id] = data;
        }
      }
      final entries = byId.values.toList();
      entries.sort((a, b) {
        final ca = a['created_at'];
        final cb = b['created_at'];
        if (ca is Timestamp && cb is Timestamp) {
          return cb.compareTo(ca);
        }
        return 0;
      });

      if (!mounted) return;
      setState(() {
        _allTimesheetEntries = entries;
        _timesheetEntry = entries.isNotEmpty ? entries.first : null;
      });
      _startElapsedTimerIfActive();
      await _resubscribeFormResponseStream();
    } catch (e) {
      debugPrint("❌ _reloadMergedTimesheetsAndForm: $e");
    }
  }

  /// Follow the canonical form response doc for this shift (updates after Daily Report submit).
  Future<void> _resubscribeFormResponseStream() async {
    if (!mounted) return;
    await _formResponseDocSubscription?.cancel();
    _formResponseDocSubscription = null;

    final formDocId =
        await ShiftFormService.loadLatestFormResponseDocumentIdForShift(
            widget.shift.id);
    if (!mounted) return;

    if (formDocId == null) {
      setState(() => _formResponse = null);
      return;
    }

    _formResponseDocSubscription = FirebaseFirestore.instance
        .collection('form_responses')
        .doc(formDocId)
        .snapshots()
        .listen((snap) {
      if (!mounted) return;
      setState(() {
        _formResponse = snap.exists ? snap.data() : null;
      });
    });
  }

  Future<void> _loadDetails() async {
    setState(() => _isLoading = true);
    try {
      debugPrint("🔍 Loading details for shift: ${widget.shift.id}");

      // OPTIMIZATION: Try both field names in parallel instead of sequentially
      final timesheetQueries = await Future.wait([
        FirebaseFirestore.instance
            .collection('timesheet_entries')
            .where('shift_id', isEqualTo: widget.shift.id)
            .where('teacher_id', isEqualTo: widget.shift.teacherId)
            .get(),
        FirebaseFirestore.instance
            .collection('timesheet_entries')
            .where('shiftId', isEqualTo: widget.shift.id)
            .where('teacherId', isEqualTo: widget.shift.teacherId)
            .get(),
      ]);

      // Use the first non-empty result
      QuerySnapshot? timesheetQuery;
      if (timesheetQueries[0].docs.isNotEmpty) {
        timesheetQuery = timesheetQueries[0];
      } else if (timesheetQueries[1].docs.isNotEmpty) {
        debugPrint("⚠️ Found timesheet using shiftId (camelCase)");
        timesheetQuery = timesheetQueries[1];
      }

      if (timesheetQuery != null && timesheetQuery.docs.isNotEmpty) {
        _allTimesheetEntries = timesheetQuery.docs.map((doc) {
          final data = doc.data() as Map<String, dynamic>;
          data['id'] = doc.id;
          return data;
        }).toList();
        // Newest first. The query no longer asks Firestore to order, because
        // a teacher may only read rows filtered by their own uid, and adding
        // that filter plus a server-side order would need a composite index.
        _allTimesheetEntries.sort((a, b) {
          final ca = a['created_at'];
          final cb = b['created_at'];
          if (ca is Timestamp && cb is Timestamp) return cb.compareTo(ca);
          return 0;
        });

        // Set the most recent one as _timesheetEntry for backward compatibility / status check
        if (mounted) {
          setState(() {
            _timesheetEntry = _allTimesheetEntries.first;
          });
        }

        debugPrint("✅ Found ${_allTimesheetEntries.length} timesheet entries");

        // 2. Find Form Response (link to the most recent timesheet or shift)
        // Check timesheet first, then check shift directly (for missed shifts)
        final formId = _timesheetEntry!['form_response_id'];
        Map<String, dynamic>? formResponse;

        if (formId != null) {
          final formDoc = await FirebaseFirestore.instance
              .collection('form_responses')
              .doc(formId)
              .get();
          if (formDoc.exists) {
            formResponse = formDoc.data();
          }
        } else {
          // Fallback queries for form response via timesheet
          var formQuery = await FirebaseFirestore.instance
              .collection('form_responses')
              .where('timesheetId', isEqualTo: _timesheetEntry!['id'])
              .limit(1)
              .get();

          if (formQuery.docs.isEmpty) {
            formQuery = await FirebaseFirestore.instance
                .collection('form_responses')
                .where('timesheet_id', isEqualTo: _timesheetEntry!['id'])
                .limit(1)
                .get();
          }

          // Also try by shiftId (camelCase) as fallback
          if (formQuery.docs.isEmpty) {
            formQuery = await FirebaseFirestore.instance
                .collection('form_responses')
                .where('shiftId', isEqualTo: widget.shift.id)
                .limit(1)
                .get();
          }

          // Also try by shift_id (snake_case) as fallback
          if (formQuery.docs.isEmpty) {
            formQuery = await FirebaseFirestore.instance
                .collection('form_responses')
                .where('shift_id', isEqualTo: widget.shift.id)
                .limit(1)
                .get();
          }

          if (formQuery.docs.isNotEmpty) {
            formResponse = formQuery.docs.first.data();
            debugPrint("✅ Found form response via fallback query");
          }
        }

        if (mounted) {
          setState(() {
            _formResponse = formResponse;
          });
        }

        // Start timer if there's an active clock-in (no clock-out)
        _startElapsedTimerIfActive();
      }

      // 3. Load modification history if shift was modified by teacher
      final shiftDoc = await FirebaseFirestore.instance
          .collection('teaching_shifts')
          .doc(widget.shift.id)
          .get();

      if (shiftDoc.exists) {
        final shiftData = shiftDoc.data();
        if (shiftData?['teacher_modified'] == true) {
          // Load modification history
          final modQuery = await FirebaseFirestore.instance
              .collection('shift_modifications')
              .where('shift_id', isEqualTo: widget.shift.id)
              .orderBy('modified_at', descending: true)
              .limit(1)
              .get();

          if (modQuery.docs.isNotEmpty) {
            final modData = modQuery.docs.first.data();
            if (mounted) {
              setState(() {
                _modificationHistory = modData;
                _displayTimezone = modData['timezone_used'] ??
                    widget.shift.teacherTimezone ??
                    'UTC';
              });
            }
          } else {
            // Fallback: use data from shift document
            if (mounted) {
              setState(() {
                _modificationHistory = {
                  'original_start_time': shiftData?['original_start_time'],
                  'original_end_time': shiftData?['original_end_time'],
                  'new_start_time': Timestamp.fromDate(widget.shift.shiftStart),
                  'new_end_time': Timestamp.fromDate(widget.shift.shiftEnd),
                  'teacher_modification_reason':
                      shiftData?['teacher_modification_reason'],
                  'teacher_modified_at': shiftData?['teacher_modified_at'],
                  'timezone_used': shiftData?['timezone_used'] ??
                      widget.shift.teacherTimezone ??
                      'UTC',
                };
                _displayTimezone = shiftData?['timezone_used'] ??
                    widget.shift.teacherTimezone ??
                    'UTC';
              });
            }
          }
        }
      } else {
        // No timesheet entries - check if shift has form linked directly (missed shift case)
        debugPrint(
            "⚠️ No timesheet entries found - checking for shift-linked form");

        // Check if shift has form_response_id directly
        final shiftDoc = await FirebaseFirestore.instance
            .collection('teaching_shifts')
            .doc(widget.shift.id)
            .get();

        if (shiftDoc.exists) {
          final shiftData = shiftDoc.data();
          final shiftFormId = shiftData?['form_response_id'];

          if (shiftFormId != null) {
            final formDoc = await FirebaseFirestore.instance
                .collection('form_responses')
                .doc(shiftFormId)
                .get();
            if (formDoc.exists) {
              if (mounted) {
                setState(() {
                  _formResponse = formDoc.data();
                });
              }
            }
          } else {
            // Try querying by shiftId (camelCase)
            var formQuery = await FirebaseFirestore.instance
                .collection('form_responses')
                .where('shiftId', isEqualTo: widget.shift.id)
                .limit(1)
                .get();

            // Also try shift_id (snake_case) if camelCase not found
            if (formQuery.docs.isEmpty) {
              formQuery = await FirebaseFirestore.instance
                  .collection('form_responses')
                  .where('shift_id', isEqualTo: widget.shift.id)
                  .limit(1)
                  .get();
            }

            if (formQuery.docs.isNotEmpty) {
              if (mounted) {
                setState(() {
                  _formResponse = formQuery.docs.first.data();
                });
              }
              debugPrint("✅ Found form response for shift via direct query");
            }
          }
        }
        debugPrint(
            "❌ No timesheet found for shift: ${widget.shift.id} after all attempts");
      }

      // 3. Load modification history if shift was modified by teacher
      final shiftDocForMod = await FirebaseFirestore.instance
          .collection('teaching_shifts')
          .doc(widget.shift.id)
          .get();

      if (shiftDocForMod.exists) {
        final shiftData = shiftDocForMod.data();
        if (shiftData?['teacher_modified'] == true) {
          // Load modification history
          final modQuery = await FirebaseFirestore.instance
              .collection('shift_modifications')
              .where('shift_id', isEqualTo: widget.shift.id)
              .orderBy('modified_at', descending: true)
              .limit(1)
              .get();

          if (modQuery.docs.isNotEmpty) {
            final modData = modQuery.docs.first.data();
            if (mounted) {
              setState(() {
                _modificationHistory = modData;
                _displayTimezone = modData['timezone_used'] ??
                    widget.shift.teacherTimezone ??
                    'UTC';
              });
            }
          } else {
            // Fallback: use data from shift document
            if (mounted) {
              setState(() {
                _modificationHistory = {
                  'original_start_time': shiftData?['original_start_time'],
                  'original_end_time': shiftData?['original_end_time'],
                  'new_start_time': Timestamp.fromDate(widget.shift.shiftStart),
                  'new_end_time': Timestamp.fromDate(widget.shift.shiftEnd),
                  'teacher_modification_reason':
                      shiftData?['teacher_modification_reason'],
                  'teacher_modified_at': shiftData?['teacher_modified_at'],
                  'timezone_used': shiftData?['timezone_used'] ??
                      widget.shift.teacherTimezone ??
                      'UTC',
                };
                _displayTimezone = shiftData?['timezone_used'] ??
                    widget.shift.teacherTimezone ??
                    'UTC';
              });
            }
          }
        }
      }

      // 4. Load any reschedule request associated with this shift
      try {
        final latest = await RescheduleRequestService.latestForShift(
          shiftId: widget.shift.id,
          teacherId: widget.shift.teacherId,
        );
        if (mounted) {
          setState(() => _rescheduleRequest = latest);
        }
      } catch (e) {
        debugPrint("Error loading reschedule request: $e");
      }
    } catch (e) {
      debugPrint("Error loading shift details: $e");
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Starts the elapsed time timer if the user is currently clocked in
  void _startElapsedTimerIfActive() {
    // Check if there's an active timesheet entry (has clock-in but no clock-out)
    for (final entry in _allTimesheetEntries) {
      final clockIn = entry['clock_in_time'] ?? entry['clock_in_timestamp'];

      if (clockIn != null && _isOpenTimesheetEntry(entry)) {
        // Found an active entry - start the timer
        if (clockIn is Timestamp) {
          _clockInTime = clockIn.toDate();
        } else if (clockIn is DateTime) {
          _clockInTime = clockIn;
        }

        if (_clockInTime != null) {
          _startElapsedTimer();
        }
        break;
      }
    }
  }

  bool _isOpenTimesheetEntry(Map<String, dynamic> entry) {
    final endTime = entry['end_time'];
    final clockOut = entry['clock_out_time'] ?? entry['clock_out_timestamp'];
    return (endTime == null || endTime == '') &&
        (clockOut == null || clockOut == '');
  }

  /// Starts the timer that updates elapsed time every second
  void _startElapsedTimer() {
    _elapsedTimer?.cancel();
    _elapsedTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted || _clockInTime == null) {
        timer.cancel();
        return;
      }

      final now = DateTime.now();
      final elapsed = now.difference(_clockInTime!);
      setState(() {
        _elapsedTime = _formatDuration(elapsed);
      });

      // AUTO CLOCK-OUT CHECK
      // If current time is past shift end time, automatically clock out
      // Add 2 seconds buffer to ensure we are definitely past end time
      if (now.isAfter(widget.shift.shiftEnd.add(const Duration(seconds: 2)))) {
        _handleAutoClockOut();
      }
    });

    // Update immediately
    if (_clockInTime != null) {
      final elapsed = DateTime.now().difference(_clockInTime!);
      setState(() {
        _elapsedTime = _formatDuration(elapsed);
      });
    }
  }

  Future<void> _handleAutoClockOut() async {
    // Prevent multiple calls
    if (_isClockingOut) return;

    _elapsedTimer?.cancel();
    debugPrint("🕒 Auto clocking out: Time exceeded shift end");

    // Call standard clock out
    await _handleClockOut();

    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content:
              Text(AppLocalizations.of(context)!.autoClockedOutShiftTimeEnded),
          backgroundColor: Colors.orange,
          duration: Duration(seconds: 3),
        ),
      );
    }
  }

  String _messageForClaimShiftError(Object e, AppLocalizations l10n) {
    final clashReason = claimClashRefusalMessage(e);
    if (clashReason != null) return clashReason;
    if (e is FirebaseFunctionsException) {
      if (e.code == 'permission-denied' &&
          ShiftTrading.isLeadershipDuty(_liveShift ?? widget.shift)) {
        return l10n.claimShiftErrorLeadersOnly;
      }
      switch (e.code) {
        case 'failed-precondition':
          return l10n.claimShiftErrorUnavailable;
        case 'already-exists':
          return l10n.claimShiftErrorAlreadyTeacher;
        case 'not-found':
          return l10n.claimShiftErrorNotFound;
        case 'unauthenticated':
          return l10n.claimShiftErrorAuth;
        case 'permission-denied':
          return l10n.claimShiftErrorPermission;
        default:
          final m = e.message;
          if (m != null && m.trim().isNotEmpty) return m;
      }
    }
    if (e is FirebaseException) {
      if (e.plugin == 'shift_claim') {
        switch (e.code) {
          case 'failed-precondition':
            return l10n.claimShiftErrorUnavailable;
          case 'already-exists':
            return l10n.claimShiftErrorAlreadyTeacher;
          case 'not-found':
            return l10n.claimShiftErrorNotFound;
          case 'unauthenticated':
            return l10n.claimShiftErrorAuth;
          default:
            final m = e.message;
            if (m != null && m.trim().isNotEmpty) return m;
        }
      }
      if (e.plugin == 'cloud_firestore' && e.code == 'permission-denied') {
        return l10n.claimShiftErrorPermission;
      }
    }
    return l10n.claimShiftErrorGeneric;
  }

  /// Claims from this dialog, which stays open until the claim is answered.
  Future<void> _handleClaimShiftFromDetails() async {
    final l10n = AppLocalizations.of(context)!;
    final currentUser = FirebaseAuth.instance.currentUser;
    if (currentUser == null) return;
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final route = ModalRoute.of(context);
    final shift = _liveShift ?? widget.shift;

    // Show confirmation dialog
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => ClaimShiftConfirmDialog(
        shift: shift,
        findClash: (start, end) => ShiftService.findTeacherClash(
          teacherId: currentUser.uid,
          start: start,
          end: end,
          excludeShiftId: shift.id,
        ),
        formatTime: (time) => DateFormat('h:mm a').format(time.toLocal()),
      ),
    );

    if (confirmed != true || !mounted) return;
    setState(() => _isLoading = true);
    SnackBar result;
    try {
      await ShiftService.claimPublishedShift(
        widget.shift.id,
        isLeadershipDuty: ShiftTrading.isLeadershipDuty(shift),
      );
      result = SnackBar(
        content: Text(l10n.shiftClaimedSuccessfullyCheckMyShifts),
        backgroundColor: const Color(0xff10B981),
      );
      widget.onRefresh?.call();
    } catch (e) {
      AppLogger.error('Error claiming shift from details: $e');
      result = SnackBar(
        content: Text(_messageForClaimShiftError(e, l10n)),
        backgroundColor: Colors.red,
        duration: const Duration(seconds: 5),
      );
    }
    if (route != null && route.isCurrent) {
      navigator.pop();
    } else if (mounted) {
      setState(() => _isLoading = false);
    }
    messenger.showSnackBar(result);
  }

  /// Takes my own offer back, so the class or duty stays with me.
  Future<void> _handleWithdrawOffer() async {
    final l10n = AppLocalizations.of(context)!;
    setState(() => _withdrawingOffer = true);
    try {
      final results = await ShiftTradeService.setOffers(
        shiftIds: [widget.shift.id],
        offered: false,
      );
      final ok = results.isNotEmpty && results.every((r) => r.ok);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
              ok ? l10n.shiftOfferTakenBack : l10n.shiftOfferNotTakenBack),
          backgroundColor:
              ok ? const Color(0xff10B981) : const Color(0xFFEF4444),
        ),
      );
      if (ok) widget.onRefresh?.call();
    } catch (e) {
      AppLogger.error('Error taking the offer back: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(l10n.shiftOfferNotTakenBack),
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _withdrawingOffer = false);
    }
  }

  /// Takes my pause request back before an admin has answered it.
  Future<void> _handleWithdrawPause(PauseRequest request) async {
    final l10n = AppLocalizations.of(context)!;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _withdrawingPause = true);
    try {
      await PauseRequestService.review(
        requestId: request.id,
        decision: PauseDecision.withdraw,
      );
      messenger.showSnackBar(
        SnackBar(
          content: Text(l10n.pauseRequestWithdrawn),
          backgroundColor: const Color(0xff10B981),
        ),
      );
      widget.onRefresh?.call();
    } catch (e) {
      AppLogger.error('Error withdrawing the pause request: $e');
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            PauseRequestService.serverMessage(e) ?? l10n.pauseWithdrawFailed,
          ),
          backgroundColor: const Color(0xFFEF4444),
        ),
      );
    } finally {
      if (mounted) setState(() => _withdrawingPause = false);
    }
  }

  Future<void> _openIssueDialog({bool startOnPause = false}) async {
    final result = await showDialog<bool>(
      context: context,
      builder: (context) => ReportScheduleIssueDialog(
        shift: _liveShift ?? widget.shift,
        startOnPause: startOnPause,
        pausePendingIds: PauseRequests.pendingShiftIds(_pauseRequests),
      ),
    );
    if (result == true && mounted) {
      // Refresh if the timezone was updated or a request was sent
      _loadDetails();
      widget.onRefresh?.call();
    }
  }

  /// What my pause request did to this class, and the way to ask for one.
  List<Widget> _buildPauseWidgets() {
    final shift = _liveShift ?? widget.shift;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null || uid != shift.teacherId) return const [];
    final request = PauseRequests.latestByShift(_pauseRequests)[shift.id];
    final state = PauseRequests.shownStateFor(request, shift);
    final canAsk = PauseRequests.canRequestPause(
      status: shift.status,
      start: shift.shiftStart,
      waiting: state == PauseState.waiting,
    );
    return [
      if (request != null && state != null && state != PauseState.left) ...[
        const SizedBox(height: 12),
        PauseStatusPanel(
          state: state,
          request: request,
          busy: _withdrawingPause,
          onWithdraw: () => _handleWithdrawPause(request),
        ),
      ],
      if (canAsk) ...[
        const SizedBox(height: 12),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: OutlinedButton.icon(
            onPressed: () => _openIssueDialog(startOnPause: true),
            icon: const Icon(Icons.pause_circle_outline, size: 18),
            label: Text(
              AppLocalizations.of(context)!.pauseAsk,
              style: GoogleFonts.inter(fontWeight: FontWeight.w600),
            ),
            style: OutlinedButton.styleFrom(
              foregroundColor: const Color(0xFFB45309),
              side: const BorderSide(color: Color(0xFFFDE68A)),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
            ),
          ),
        ),
      ],
    ];
  }

  /// Shown while this class or duty is on offer. Its holder can take the
  /// offer back from here.
  Widget _buildOfferedBanner() {
    final l10n = AppLocalizations.of(context)!;
    final shift = _liveShift ?? widget.shift;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final isMine = uid != null && shift.teacherId == uid;
    final isDuty = ShiftTrading.isLeadershipDuty(shift);
    const color = Color(0xFF7C3AED);

    final String subtitle;
    if (isMine) {
      subtitle =
          isDuty ? l10n.shiftOfferedDutyHint : l10n.shiftOfferedClassHint;
    } else {
      final by = (shift.originalTeacherName ?? '').trim().isNotEmpty
          ? shift.originalTeacherName!.trim()
          : shift.teacherName;
      subtitle = l10n.shiftOfferedBy(by);
    }

    return Container(
      padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
      decoration: BoxDecoration(
        color: color.withOpacity(0.08),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withOpacity(0.3)),
      ),
      child: Row(
        children: [
          const Icon(Icons.swap_horiz, color: color, size: 24),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  l10n.shiftOfferedChip,
                  style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                    color: color,
                  ),
                ),
                Text(
                  subtitle,
                  style: GoogleFonts.inter(
                    fontSize: 12,
                    color: const Color(0xFF475569),
                  ),
                ),
              ],
            ),
          ),
          if (isMine) ...[
            const SizedBox(width: 8),
            TextButton(
              onPressed: _withdrawingOffer ? null : _handleWithdrawOffer,
              style: TextButton.styleFrom(foregroundColor: color),
              child: _withdrawingOffer
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(
                      l10n.shiftOfferTakeBack,
                      style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                    ),
            ),
          ],
        ],
      ),
    );
  }

  /// Stops the elapsed time timer
  void _stopElapsedTimer() {
    _elapsedTimer?.cancel();
    setState(() {
      _elapsedTime = "00:00:00";
      _clockInTime = null;
    });
  }

  /// Formats a duration into HH:MM:SS string
  String _formatDuration(Duration duration) {
    final hours = duration.inHours.toString().padLeft(2, '0');
    final minutes = (duration.inMinutes % 60).toString().padLeft(2, '0');
    final seconds = (duration.inSeconds % 60).toString().padLeft(2, '0');
    return '$hours:$minutes:$seconds';
  }

  // Check if clock-in is allowed right now
  bool get _canClockInNow {
    return ShiftService.canClockInNow(_liveShift ?? widget.shift);
  }

  // Build the video call button for joining meetings
  Widget _buildVideoCallButton() {
    final shift = _liveShift ?? widget.shift;
    final canJoin = VideoCallService.canJoinClass(shift);
    final timeUntil = VideoCallService.getTimeUntilCanJoin(shift);

    return Expanded(
      child: ElevatedButton.icon(
        onPressed: canJoin ? () => _handleJoinVideoCall() : null,
        icon: const Icon(Icons.videocam, size: 20),
        label: Text(
          canJoin
              ? "Join Class"
              : timeUntil != null
                  ? "Join (${_formatTimeUntil(timeUntil)})"
                  : "Class Ended",
          style: GoogleFonts.inter(fontWeight: FontWeight.w600),
        ),
        style: ElevatedButton.styleFrom(
          backgroundColor:
              canJoin ? const Color(0xFF0E72ED) : const Color(0xFF94A3B8),
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(vertical: 14),
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        ),
      ),
    );
  }

  String _formatTimeUntil(Duration duration) {
    final minutes = duration.inMinutes;
    if (minutes < 60) {
      return '${minutes}m';
    }
    final hours = minutes ~/ 60;
    final remainingMins = minutes % 60;
    if (remainingMins == 0) {
      return '${hours}h';
    }
    return '${hours}h ${remainingMins}m';
  }

  Future<void> _handleJoinVideoCall() async {
    final shift = _liveShift ?? widget.shift;

    if (!VideoCallService.hasVideoCall(shift)) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content:
              Text(AppLocalizations.of(context)!.noVideoCallIsConfiguredFor),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    // Use VideoCallService to join the class
    await VideoCallService.joinClass(context, shift, isTeacher: true);
  }

  Future<void> _handleRecordingToggle(bool enabled) async {
    final l10n = AppLocalizations.of(context)!;
    final shift = _liveShift ?? widget.shift;

    setState(() {
      _recordingToggleBusy = true;
      _recordingEnabledLocal = enabled;
    });

    try {
      await ClassVideoService.setRecordingEnabled(
        shiftId: shift.id,
        enabled: enabled,
      );
      if (!mounted) return;
      setState(() {
        _liveShift = shift.copyWith(realtimeKitRecordingEnabled: enabled);
        _recordingEnabledLocal = enabled;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            enabled
                ? l10n.classRecordingPermissionEnabled
                : l10n.classRecordingPermissionDisabled,
          ),
          behavior: SnackBarBehavior.floating,
        ),
      );
    } catch (e) {
      AppLogger.error('ShiftDetailsDialog: recording toggle failed: $e');
      if (!mounted) return;
      setState(() {
        _recordingEnabledLocal = shift.realtimeKitRecordingEnabled;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(l10n.classRecordingPermissionUpdateFailed),
          backgroundColor: Colors.red,
          behavior: SnackBarBehavior.floating,
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _recordingToggleBusy = false);
      }
    }
  }

  Widget _buildRecordingPermissionSection() {
    final l10n = AppLocalizations.of(context)!;
    final shift = _liveShift ?? widget.shift;
    if (!shift.hasVideoCall) return const SizedBox.shrink();

    final enabled = _recordingEnabledLocal ?? shift.realtimeKitRecordingEnabled;

    return _buildSection(
      title: l10n.classRecordingPermissionTitle,
      icon: Icons.fiber_manual_record_outlined,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                enabled
                    ? l10n.classRecordingPermissionTeacherAllowed
                    : l10n.classRecordingPermissionTeacherBlocked,
                style: GoogleFonts.inter(
                  fontSize: 14,
                  color: const Color(0xFF334155),
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
            if (_isAdmin)
              Switch(
                value: enabled,
                activeThumbColor: const Color(0xFF0386FF),
                onChanged: _recordingToggleBusy ? null : _handleRecordingToggle,
              ),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          _isAdmin
              ? l10n.classRecordingPermissionAdminHelp
              : l10n.classRecordingPermissionTeacherHelp,
          style: GoogleFonts.inter(
            fontSize: 12,
            color: const Color(0xFF64748B),
          ),
        ),
      ],
    );
  }

  // Check if this is an upcoming shift (not yet time to clock in)
  bool get _isUpcoming {
    final now = DateTime.now();
    final shift = _liveShift ?? widget.shift;
    final status = shift.status;

    // If status is active, it's definitely not upcoming
    if (status == ShiftStatus.active) return false;

    return shift.shiftStart.isAfter(now) && status == ShiftStatus.scheduled;
  }

  /// Claim is only for **other** teachers taking a published slot — never the assignee.
  bool get _shouldOfferClaimShift {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    final shift = _liveShift ?? widget.shift;
    if (uid == null) return false;
    if (shift.teacherId.isNotEmpty && shift.teacherId == uid) return false;
    return widget.onClaimShift != null || shift.isPublished;
  }

  // Check if shift is currently active (clocked in)
  bool get _isActive {
    // Check if ANY entry is currently active (has clock in but no clock out)
    for (final entry in _allTimesheetEntries) {
      final clockIn = entry['clock_in_time'] ?? entry['clock_in_timestamp'];

      if (clockIn != null && _isOpenTimesheetEntry(entry)) {
        return true;
      }
    }

    // STRICT CHECK: Only return true if we found an active timesheet entry.
    // ShiftStatus.active just means the class time has started, not that the teacher clocked in.
    return false;
  }

  // Check if shift is completed
  bool get _isCompleted {
    final status = _liveShift?.status ?? widget.shift.status;

    // STRICT: Only show completed if the cloud function has determined it
    // The cloud function (handleShiftEndTask) sets the status based on worked vs scheduled time
    // We trust the backend's calculation with 0 tolerance
    return status == ShiftStatus.completed ||
        status == ShiftStatus.fullyCompleted;
  }

  // Check if shift was missed
  bool get _isMissed {
    final now = DateTime.now();
    final status = _liveShift?.status ?? widget.shift.status;

    return (status == ShiftStatus.missed) ||
        (widget.shift.shiftEnd.isBefore(now) &&
            status == ShiftStatus.scheduled &&
            _timesheetEntry == null);
  }

  Future<void> _handleClockIn() async {
    setState(() => _isClockingIn = true);

    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) throw Exception('Not authenticated');

      // Get location
      final location = await LocationService.getCurrentLocation();
      if (location == null) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(AppLocalizations.of(context)!.clockInLocationError),
              backgroundColor: Colors.red,
            ),
          );
        }
        return;
      }

      // Clock in
      final result = await ShiftTimesheetService.clockInToShift(
        user.uid,
        widget.shift.id,
        location: location,
        platform: 'mobile',
      );

      if (result['success'] == true) {
        final now = DateTime.now();
        final timesheetEntry =
            result['timesheetEntry'] as Map<String, dynamic>?;

        final activeEntry = <String, dynamic>{
          if (timesheetEntry != null) ...timesheetEntry,
          'id': timesheetEntry?['documentId'] ?? timesheetEntry?['id'],
          'shift_id': widget.shift.id,
          'clock_in_timestamp':
              timesheetEntry?['clock_in_timestamp'] ?? Timestamp.fromDate(now),
          'start_time':
              timesheetEntry?['start_time'] ?? DateFormat('h:mm a').format(now),
          'end_time': '',
          'clock_out_timestamp': null,
        };

        setState(() {
          _clockInTime = now;
          _liveShift = (_liveShift ?? widget.shift).copyWith(
            clockInTime: now,
            clockOutTime: null,
            status: ShiftStatus.active,
          );
          _timesheetEntry = activeEntry;
          _allTimesheetEntries
              .removeWhere((entry) => entry['id'] == activeEntry['id']);
          _allTimesheetEntries.insert(0, activeEntry);
        });

        _startElapsedTimer();

        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(AppLocalizations.of(context)!.clockInSuccess),
              backgroundColor: Colors.green,
            ),
          );
          widget.onRefresh?.call();
          unawaited(_reloadMergedTimesheetsAndForm());
        }
      } else {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                result['message'] ??
                    AppLocalizations.of(context)!.timeClockClockInFailed,
              ),
              backgroundColor: Colors.red,
            ),
          );
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(AppLocalizations.of(context)!.errorE),
              backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _isClockingIn = false);
    }
  }

  Future<void> _handleClockOut() async {
    setState(() => _isClockingOut = true);

    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) throw Exception('Not authenticated');
      final shiftForClockOut = _liveShift ?? widget.shift;
      String? clockOutNote;

      if (ShiftTimesheetService.requiresClockOutNote(shiftForClockOut)) {
        clockOutNote = await _showClockOutNoteDialog(shiftForClockOut);
        if (clockOutNote == null) return;
      }

      // Get location
      final location = await LocationService.getCurrentLocation();
      if (location == null) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(AppLocalizations.of(context)!.clockInLocationError),
              backgroundColor: Colors.red,
            ),
          );
        }
        return;
      }

      // Clock out
      final result = await ShiftTimesheetService.clockOutFromShift(
        user.uid,
        shiftForClockOut.id,
        location: location,
        platform: 'mobile',
        employeeNote: clockOutNote,
      );

      if (result['success'] == true) {
        // Stop the elapsed timer
        _stopElapsedTimer();

        if (mounted) {
          Navigator.pop(context); // Close the shift details dialog

          // Extract timesheetId from the result
          // The service returns 'timesheetEntry' with 'documentId' inside
          final timesheetEntry =
              result['timesheetEntry'] as Map<String, dynamic>?;
          final timesheetId =
              timesheetEntry?['documentId'] ?? _timesheetEntry?['id'];

          debugPrint('🕐 Clock-out successful. TimesheetId: $timesheetId');

          // RELOAD details to fetch all timesheets including the new one
          if (mounted) {
            await _loadDetails();
          }

          // Navigate to Daily Class Report (new template system)
          if (mounted && timesheetId != null) {
            final template = await FormTemplateService.getActiveDailyTemplate();
            if (template != null && mounted) {
              Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (context) => FormScreen(
                    template: template,
                    timesheetId: timesheetId,
                    shiftId: widget.shift.id,
                  ),
                ),
              ).then((_) {
                widget.onRefresh?.call();
              });
            } else if (mounted) {
              widget.onRefresh?.call();
            }
          } else if (mounted) {
            widget.onRefresh?.call();
          }
        }
      } else {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                result['message'] ??
                    AppLocalizations.of(context)!.timeClockClockOutFailed,
              ),
              backgroundColor: Colors.red,
            ),
          );
        }
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text(AppLocalizations.of(context)!.errorE),
              backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _isClockingOut = false);
    }
  }

  Future<String?> _showClockOutNoteDialog(TeachingShift shift) async {
    final l10n = AppLocalizations.of(context)!;
    final status = ShiftTimesheetService.clockOutStatusForShift(shift);
    final minutes = ShiftTimesheetService.clockOutDeviationMinutes(shift).abs();
    final controller = TextEditingController();
    final formKey = GlobalKey<FormState>();

    final result = await showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        final isEarly = status == 'early';
        return AlertDialog(
          shape:
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          title: Text(isEarly
              ? l10n.timeClockEarlyClockOutTitle
              : l10n.timeClockLateClockOutTitle),
          content: Form(
            key: formKey,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(isEarly
                    ? l10n.timeClockEarlyClockOutBody(minutes)
                    : l10n.timeClockLateClockOutBody(minutes)),
                const SizedBox(height: 16),
                TextFormField(
                  controller: controller,
                  maxLines: 3,
                  decoration: InputDecoration(
                    labelText: l10n.timeClockClockOutNoteLabel,
                    hintText: l10n.timeClockClockOutNoteHint,
                    border: const OutlineInputBorder(),
                  ),
                  validator: (value) {
                    if (value == null || value.trim().isEmpty) {
                      return l10n.timeClockClockOutNoteRequired;
                    }
                    return null;
                  },
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: Text(l10n.commonCancel),
            ),
            ElevatedButton(
              onPressed: () {
                if (formKey.currentState?.validate() != true) return;
                Navigator.pop(dialogContext, controller.text.trim());
              },
              child: Text(l10n.timeClockContinueClockOut),
            ),
          ],
        );
      },
    );

    controller.dispose();
    return result;
  }

  void _showEditTimesheetDialog(String timesheetId) {
    // Find the specific timesheet entry by ID instead of using the first one
    final entryToEdit = _allTimesheetEntries.firstWhere(
      (e) => e['id'] == timesheetId,
      orElse: () => _timesheetEntry ?? {},
    );

    if (entryToEdit.isEmpty) return;

    // Check if timesheet has been approved - if so, prevent editing
    final status = entryToEdit['status'] as String?;
    final editApproved = entryToEdit['edit_approved'] as bool?;

    // Prevent editing if:
    // 1. Status is 'approved' OR
    // 2. edit_approved is true (admin has approved an edit)
    if (status == 'approved' || editApproved == true) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Row(
            children: [
              const Icon(Icons.lock, color: Colors.white, size: 20),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  AppLocalizations.of(context)!.thisTimesheetHasBeenApprovedAnd,
                  style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
          backgroundColor: const Color(0xFFEF4444),
          duration: const Duration(seconds: 4),
          behavior: SnackBarBehavior.floating,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(10),
          ),
        ),
      );
      return;
    }

    showDialog(
      context: context,
      builder: (context) => EditTimesheetDialog(
        timesheetId: timesheetId,
        timesheetData: Map<String, dynamic>.from(entryToEdit),
        onUpdated: () {
          // Reload timesheet data after edit
          _loadDetails();
          widget.onRefresh?.call();
        },
      ),
    );
  }

  /// Shows a dialog to reassign this shift to a different teacher
  void _showReassignTeacherDialog() async {
    final l10n = AppLocalizations.of(context)!;

    // Load available teachers
    final teachersSnapshot = await FirebaseFirestore.instance
        .collection('users')
        .where('user_type', isEqualTo: 'teacher')
        .where('is_active', isEqualTo: true)
        .get();

    final teachers = teachersSnapshot.docs
        .where((doc) =>
            doc.id != widget.shift.teacherId) // Exclude current teacher
        .map((doc) {
          final data = doc.data();
          return {
            'id': doc.id,
            'name':
                '${data['first_name'] ?? ''} ${data['last_name'] ?? ''}'.trim(),
            'email': data['e-mail'] ?? data['email'] ?? '',
            'phone': data['phone_number'] ??
                data['phoneNumber'] ??
                data['mobile_phone'] ??
                data['mobilePhone'] ??
                data['phone'] ??
                '',
            'studentCode': data['student_code'] ?? data['studentCode'] ?? '',
            'kioskCode': data['kiosk_code'] ?? data['kioskCode'] ?? '',
            'timezone': data['timezone'] ?? 'UTC',
          };
        })
        .where((t) => (t['name'] as String).isNotEmpty)
        .toList()
      ..sort((a, b) => (a['name'] as String).compareTo(b['name'] as String));

    if (!mounted) return;

    String searchQuery = '';
    String? selectedTeacherId;
    String? selectedTeacherName;

    await showDialog(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, setDialogState) {
            final filtered = teachers.where((t) {
              if (searchQuery.isEmpty) return true;
              return AppSearch.matchesMap(
                query: searchQuery,
                data: t,
              );
            }).toList();

            return AlertDialog(
              shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16)),
              title: Row(
                children: [
                  const Icon(Icons.swap_horiz, color: Color(0xFF8B5CF6)),
                  const SizedBox(width: 8),
                  Text(l10n.shiftReassignTitle,
                      style: GoogleFonts.inter(
                          fontSize: 18, fontWeight: FontWeight.w600)),
                ],
              ),
              content: SizedBox(
                width: 400,
                height: 400,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Show original teacher
                    Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFEF3C7),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.person,
                              size: 16, color: Color(0xFFF59E0B)),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              l10n.shiftOriginalTeacher(
                                  widget.shift.teacherName ?? ''),
                              style: GoogleFonts.inter(
                                  fontSize: 13, color: const Color(0xFF92400E)),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    // Search field
                    TextField(
                      decoration: InputDecoration(
                        hintText: l10n.shiftSearchTeacher,
                        prefixIcon: const Icon(Icons.search, size: 20),
                        border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8)),
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 10),
                        isDense: true,
                      ),
                      onChanged: (value) =>
                          setDialogState(() => searchQuery = value),
                    ),
                    const SizedBox(height: 8),
                    // Teacher list
                    Expanded(
                      child: filtered.isEmpty
                          ? Center(
                              child: Text(l10n.shiftNoTeachersFound,
                                  style: GoogleFonts.inter(
                                      color: const Color(0xFF9CA3AF))))
                          : ListView.builder(
                              itemCount: filtered.length,
                              itemBuilder: (context, index) {
                                final teacher = filtered[index];
                                final isSelected =
                                    selectedTeacherId == teacher['id'];
                                return ListTile(
                                  dense: true,
                                  selected: isSelected,
                                  selectedTileColor:
                                      const Color(0xFF8B5CF6).withOpacity(0.1),
                                  shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(8)),
                                  leading: CircleAvatar(
                                    radius: 16,
                                    backgroundColor: isSelected
                                        ? const Color(0xFF8B5CF6)
                                        : const Color(0xFF0386FF)
                                            .withOpacity(0.1),
                                    child: Text(
                                      (teacher['name'] as String).isNotEmpty
                                          ? (teacher['name'] as String)[0]
                                              .toUpperCase()
                                          : '?',
                                      style: GoogleFonts.inter(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                        color: isSelected
                                            ? Colors.white
                                            : const Color(0xFF0386FF),
                                      ),
                                    ),
                                  ),
                                  title: Text(teacher['name'] as String,
                                      style: GoogleFonts.inter(
                                          fontSize: 13,
                                          fontWeight: FontWeight.w500)),
                                  subtitle: Text(teacher['email'] as String,
                                      style: GoogleFonts.inter(
                                          fontSize: 11,
                                          color: const Color(0xFF9CA3AF))),
                                  trailing: isSelected
                                      ? const Icon(Icons.check_circle,
                                          color: Color(0xFF8B5CF6), size: 20)
                                      : null,
                                  onTap: () {
                                    setDialogState(() {
                                      selectedTeacherId =
                                          teacher['id'] as String;
                                      selectedTeacherName =
                                          teacher['name'] as String;
                                    });
                                  },
                                );
                              },
                            ),
                    ),
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(dialogContext),
                  child: Text(l10n.commonCancel),
                ),
                ElevatedButton(
                  onPressed: selectedTeacherId == null
                      ? null
                      : () async {
                          Navigator.pop(dialogContext);
                          await _performReassignment(
                              selectedTeacherId!, selectedTeacherName!);
                        },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFF8B5CF6),
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8)),
                  ),
                  child: Text(l10n.shiftReassignTitle),
                ),
              ],
            );
          },
        );
      },
    );
  }

  Future<void> _performReassignment(
      String newTeacherId, String newTeacherName) async {
    final l10n = AppLocalizations.of(context)!;
    try {
      // Update the shift document directly in Firestore
      await FirebaseFirestore.instance
          .collection('teaching_shifts')
          .doc(widget.shift.id)
          .update({
        'original_teacher_id': widget.shift.teacherId,
        'original_teacher_name': widget.shift.teacherName,
        'teacher_id': newTeacherId,
        'teacher_name': newTeacherName,
        'updated_at': FieldValue.serverTimestamp(),
        'reassigned_at': FieldValue.serverTimestamp(),
        'reassigned_by': FirebaseAuth.instance.currentUser?.uid,
      });

      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(l10n.shiftReassignSuccess),
            backgroundColor: const Color(0xFF10B981),
          ),
        );
        _loadDetails();
        widget.onRefresh?.call();
      }
    } catch (e) {
      AppLogger.error('Shift reassignment failed: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(l10n.shiftReassignError),
            backgroundColor: const Color(0xFFEF4444),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      backgroundColor: Colors.white,
      insetPadding: const EdgeInsets.all(16),
      child: Container(
        constraints: const BoxConstraints(maxWidth: 500, maxHeight: 750),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _buildHeader(),
            Expanded(
              child: _isLoading
                  ? const Center(child: CircularProgressIndicator())
                  : SingleChildScrollView(
                      padding: const EdgeInsets.all(20),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _buildStatusBanner(),
                          if ((_liveShift ?? widget.shift).isPublished) ...[
                            const SizedBox(height: 12),
                            _buildOfferedBanner(),
                          ],
                          ..._buildPauseWidgets(),
                          const SizedBox(height: 20),
                          _buildShiftInfoSection(),
                          const SizedBox(height: 20),
                          _buildParticipantsSection(),
                          const SizedBox(height: 20),
                          _buildRecordingPermissionSection(),
                          const SizedBox(height: 20),
                          _buildTimesheetSection(),
                          const SizedBox(height: 20),
                          _buildApprovalStatusSection(),
                          const SizedBox(height: 20),
                          _buildModificationHistorySection(),
                          const SizedBox(height: 20),
                          DecisionHistoryCard(
                            entityType: 'shift',
                            entityId: widget.shift.id,
                            entityLabel: widget.shift.displayName,
                            fallbackEvents: [
                              if (widget.shift.createdByAdminId.isNotEmpty)
                                DecisionAuditFallback(
                                  action: 'shift.created',
                                  actorUid: widget.shift.createdByAdminId,
                                  actorName: widget.shift.createdByName,
                                  actorEmail: widget.shift.createdByEmail,
                                  occurredAt: widget.shift.createdAt,
                                ),
                            ],
                          ),
                          const SizedBox(height: 20),
                          _buildFormSection(),
                        ],
                      ),
                    ),
            ),
            _buildFooterActions(),
          ],
        ),
      ),
    );
  }

  Widget _buildHeader() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: const BoxDecoration(
        color: Color(0xFFF8FAFC),
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
        border: Border(bottom: BorderSide(color: Color(0xFFE2E8F0))),
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: const Color(0xFF0386FF).withOpacity(0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: const Icon(Icons.event_note,
                color: Color(0xFF0386FF), size: 24),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  AppLocalizations.of(context)!.shiftDetails,
                  style: GoogleFonts.inter(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: const Color(0xFF1E293B),
                  ),
                ),
                Text(
                  widget.shift.displayName,
                  style: GoogleFonts.inter(
                    fontSize: 13,
                    color: const Color(0xFF64748B),
                  ),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
              ],
            ),
          ),
          // Admin: Reassign shift to another teacher
          if (_isAdmin && widget.shift.shiftStart.isAfter(DateTime.now()))
            IconButton(
              icon: const Icon(Icons.swap_horiz,
                  color: Color(0xFF8B5CF6), size: 20),
              tooltip: AppLocalizations.of(context)!.shiftReassignTeacher,
              onPressed: _showReassignTeacherDialog,
            ),
          // Reschedule & Report Issue buttons (for teachers)
          if (FirebaseAuth.instance.currentUser?.uid ==
              widget.shift.teacherId) ...[
            // Only show reschedule if shift hasn't started yet
            if (widget.shift.shiftStart.isAfter(DateTime.now()))
              IconButton(
                icon: const Icon(Icons.schedule,
                    color: Color(0xFF0386FF), size: 20),
                tooltip: AppLocalizations.of(context)!.shiftReschedule,
                onPressed: () async {
                  final result = await showDialog<bool>(
                    context: context,
                    builder: (context) =>
                        RescheduleShiftDialog(shift: widget.shift),
                  );
                  if (result == true) {
                    _loadDetails();
                    widget.onRefresh?.call();
                  }
                },
              ),
            IconButton(
              icon: const Icon(Icons.report_problem,
                  color: Color(0xFFF59E0B), size: 20),
              tooltip: AppLocalizations.of(context)!.shiftReportIssue,
              onPressed: _openIssueDialog,
            ),
          ],
          IconButton(
            icon: const Icon(Icons.close, color: Color(0xFF64748B)),
            onPressed: () => Navigator.pop(context),
          ),
        ],
      ),
    );
  }

  Widget _buildStatusBanner() {
    final l10n = AppLocalizations.of(context)!;
    Color color;
    String label;
    IconData icon;
    String subtitle = '';

    if (_isActive) {
      color = const Color(0xFF10B981);
      label = l10n.shiftStatusInProgress;
      icon = Icons.play_circle_fill;
      subtitle = l10n.shiftElapsedTime(_elapsedTime);
    } else if ((_liveShift ?? widget.shift).isPaused) {
      color = const Color(0xFFD97706);
      label = l10n.shiftStatusPaused;
      icon = Icons.pause_circle_outline;
    } else if (_isCompleted) {
      color = const Color(0xFF8B5CF6);
      label = l10n.shiftStatusFullyCompleted;
      icon = Icons.check_circle;
      subtitle = l10n.shiftStatusAllScheduledTimeWorked;
    } else if ((_liveShift?.status ?? widget.shift.status) ==
        ShiftStatus.partiallyCompleted) {
      color = const Color(0xFFF59E0B);
      label = l10n.shiftStatusPartiallyCompleted;
      icon = Icons.timelapse;
      subtitle = l10n.shiftStatusSomeTimeWorked;
    } else if (_isMissed) {
      color = const Color(0xFFEF4444);
      label = l10n.shiftStatusMissed;
      icon = Icons.cancel;
      subtitle = l10n.shiftStatusNotAttended;
    } else if (_canClockInNow) {
      color = const Color(0xFF10B981);
      label = l10n.shiftStatusReadyToStart;
      icon = Icons.login;
      subtitle = l10n.shiftStatusCanClockInNow;
    } else if (_isUpcoming) {
      color = const Color(0xFF0386FF);
      label = l10n.shiftStatusUpcoming;
      icon = Icons.schedule;
      final timeUntil = widget.shift.shiftStart.difference(DateTime.now());
      if (timeUntil.inDays > 0) {
        subtitle = l10n.shiftStartsInDays(timeUntil.inDays);
      } else if (timeUntil.inHours > 0) {
        subtitle = l10n.shiftStartsInHours(timeUntil.inHours);
      } else {
        subtitle = l10n.shiftStartsInMinutes(timeUntil.inMinutes);
      }
    } else {
      color = const Color(0xFF64748B);
      label = _localizedShiftStatusLabel(
        _liveShift?.status ?? widget.shift.status,
        l10n,
      );
      icon = Icons.info_outline;
    }

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: color.withOpacity(0.1),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withOpacity(0.3)),
      ),
      child: Row(
        children: [
          Icon(icon, color: color, size: 28),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: GoogleFonts.inter(
                    fontSize: 16,
                    fontWeight: FontWeight.w700,
                    color: color,
                  ),
                ),
                if (subtitle.isNotEmpty)
                  Text(
                    subtitle,
                    style: GoogleFonts.inter(
                      fontSize: 13,
                      color: color.withOpacity(0.8),
                    ),
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildShiftInfoSection() {
    final duration = widget.shift.shiftEnd.difference(widget.shift.shiftStart);
    final hours = duration.inMinutes / 60.0;

    return _buildSection(
      title: AppLocalizations.of(context)!.scheduleInformation,
      icon: Icons.calendar_today_outlined,
      children: [
        _detailRow("Date",
            DateFormat('EEEE, MMMM d, yyyy').format(widget.shift.shiftStart)),
        _detailRow("Time",
            "${DateFormat('h:mm a').format(widget.shift.shiftStart)} - ${DateFormat('h:mm a').format(widget.shift.shiftEnd)}"),
        _detailRow(
          "Duration",
          AppLocalizations.of(context)!
              .shiftDurationHours(hours.toStringAsFixed(1)),
        ),
        _detailRow("Subject", widget.shift.effectiveSubjectDisplayName),
        if (widget.shift.hourlyRate > 0)
          _detailRow(
            "Hourly Rate",
            AppLocalizations.of(context)!.shiftHourlyRateValue(
                widget.shift.hourlyRate.toStringAsFixed(2)),
          ),
        if (widget.shift.notes != null && widget.shift.notes!.isNotEmpty)
          _detailRow("Notes", widget.shift.notes!),
      ],
    );
  }

  Widget _buildParticipantsSection() {
    return _buildSection(
      title: AppLocalizations.of(context)!.participants,
      icon: Icons.people_outline,
      children: [
        _detailRow("Teacher", widget.shift.teacherName),
        if (widget.shift.studentNames.isNotEmpty)
          _detailRow(
            "Students",
            widget.shift.studentNames.length == 1
                ? widget.shift.studentNames.first
                : "${widget.shift.studentNames.length} students",
          ),
        if (widget.shift.studentNames.length > 1)
          Padding(
            padding: const EdgeInsets.only(left: 24, top: 4),
            child: Wrap(
              spacing: 8,
              runSpacing: 4,
              children: widget.shift.studentNames.map((name) {
                return Chip(
                  label: Text(name, style: GoogleFonts.inter(fontSize: 12)),
                  backgroundColor: const Color(0xFFF1F5F9),
                  padding: EdgeInsets.zero,
                  visualDensity: VisualDensity.compact,
                );
              }).toList(),
            ),
          ),
      ],
    );
  }

  Widget _buildTimesheetSection() {
    // 1. If we have timesheet entries, show them
    if (_allTimesheetEntries.isNotEmpty) {
      // Calculate total worked seconds across all entries (for precision)
      // Use effective_end_timestamp (capped) or cap clock_out_time to shift end for consistency
      int totalSeconds = 0;
      for (final entry in _allTimesheetEntries) {
        final clockIn = entry['clock_in_time'] ?? entry['clock_in_timestamp'];
        // Prefer effective_end_timestamp (capped time) for consistency with payment calculation
        final clockOut = entry['effective_end_timestamp'] ??
            entry['clock_out_time'] ??
            entry['clock_out_timestamp'];

        if (clockIn != null &&
            clockIn is Timestamp &&
            clockOut != null &&
            clockOut is Timestamp) {
          DateTime start = clockIn.toDate();
          DateTime end = clockOut.toDate();

          // Cap at shift end time to match payment calculation
          if (end.isAfter(widget.shift.shiftEnd)) {
            end = widget.shift.shiftEnd;
          }

          // Cap start time at shift start (shouldn't happen, but safety check)
          if (start.isBefore(widget.shift.shiftStart)) {
            start = widget.shift.shiftStart;
          }

          final duration = end.difference(start);
          if (!duration.isNegative) {
            totalSeconds += duration.inSeconds;
          }
        }
      }

      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildSection(
            title: AppLocalizations.of(context)!
                .shiftTimesheetRecords(_allTimesheetEntries.length),
            icon: Icons.access_time,
            children: [
              if (totalSeconds > 0)
                _detailRow("Total Worked",
                    _formatDuration(Duration(seconds: totalSeconds))),
              const Divider(),
              ..._allTimesheetEntries.map((entry) {
                final clockIn =
                    entry['clock_in_time'] ?? entry['clock_in_timestamp'];
                final clockOut =
                    entry['clock_out_time'] ?? entry['clock_out_timestamp'];
                DateTime? start;
                DateTime? end;

                if (clockIn != null && clockIn is Timestamp)
                  start = clockIn.toDate();
                // Use effective_end_timestamp (capped) for display consistency
                final effectiveEnd =
                    entry['effective_end_timestamp'] ?? clockOut;
                if (effectiveEnd != null && effectiveEnd is Timestamp) {
                  end = effectiveEnd.toDate();
                  // Cap at shift end for display
                  if (end.isAfter(widget.shift.shiftEnd)) {
                    end = widget.shift.shiftEnd;
                  }
                }

                final isEntryCompleted = end != null;
                final timesheetId = entry['id'] as String?;

                return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _detailRow(
                      "Clock In",
                      start != null
                          ? DateFormat('h:mm a').format(start)
                          : AppLocalizations.of(context)!.commonUnknown,
                    ),
                    _detailRow(
                      "Clock Out",
                      end != null
                          ? DateFormat('h:mm a').format(end)
                          : AppLocalizations.of(context)!.shiftActiveNow,
                    ),
                    if (end != null && start != null) ...[
                      // Cap start time at shift start for display
                      _detailRow(
                          "Duration",
                          _formatDuration(end.difference(
                              start.isBefore(widget.shift.shiftStart)
                                  ? widget.shift.shiftStart
                                  : start))),
                    ],
                    if (isEntryCompleted && timesheetId != null) ...[
                      Padding(
                        padding: const EdgeInsets.only(top: 8.0),
                        child: () {
                          // Check if this entry is approved
                          final entryStatus = entry['status'] as String?;
                          final editApproved = entry['edit_approved'] as bool?;
                          final isApproved =
                              entryStatus == 'approved' || editApproved == true;

                          return SizedBox(
                            width: double.infinity,
                            child: OutlinedButton.icon(
                              onPressed: () =>
                                  _showEditTimesheetDialog(timesheetId),
                              icon: Icon(
                                isApproved ? Icons.history : Icons.edit,
                                size: 16,
                              ),
                              label: Text(
                                isApproved
                                    ? "Request Correction"
                                    : "Edit Entry",
                                style: GoogleFonts.inter(fontSize: 12),
                              ),
                              style: OutlinedButton.styleFrom(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 8),
                                visualDensity: VisualDensity.compact,
                                foregroundColor: isApproved
                                    ? const Color(0xFFF59E0B)
                                    : const Color(0xFF0386FF),
                                side: BorderSide(
                                  color: isApproved
                                      ? const Color(0xFFF59E0B)
                                      : const Color(0xFF0386FF),
                                ),
                              ),
                            ),
                          );
                        }(),
                      ),
                      // Show approval badge if approved
                      if ((entry['status'] as String?) == 'approved' ||
                          (entry['edit_approved'] as bool?) == true)
                        Padding(
                          padding: const EdgeInsets.only(top: 8.0),
                          child: Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 12, vertical: 6),
                            decoration: BoxDecoration(
                              color: const Color(0xFFDCFCE7),
                              borderRadius: BorderRadius.circular(6),
                              border:
                                  Border.all(color: const Color(0xFF86EFAC)),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(Icons.verified,
                                    size: 14, color: Color(0xFF059669)),
                                const SizedBox(width: 6),
                                Text(
                                  AppLocalizations.of(context)!.adminApproved,
                                  style: GoogleFonts.inter(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w600,
                                    color: const Color(0xFF059669),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                    ],
                    const Divider(),
                  ],
                );
              }).toList(),
            ],
          ),
        ],
      );
    }

    // 2. If no timesheet, show warning ONLY if it should exist (past/completed)
    final now = DateTime.now();
    // Check if shift is past its end time
    final isPast = widget.shift.shiftEnd.isBefore(now);
    // Check if shift is marked as completed/missed or is past due
    final shouldHaveTimesheet = _isCompleted || _isMissed || isPast;

    // Only show warning if it should have a timesheet but doesn't (and isn't active)
    if (shouldHaveTimesheet && !_isActive && !_canClockInNow && !_isUpcoming) {
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFFEE2E2),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFFFCA5A5)),
        ),
        child: Row(
          children: [
            const Icon(Icons.error_outline, color: Color(0xFFDC2626), size: 24),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                AppLocalizations.of(context)!.noTimesheetRecordFoundForThis,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w500,
                  color: const Color(0xFFDC2626),
                ),
              ),
            ),
          ],
        ),
      );
    }

    return const SizedBox.shrink();
  }

  // Approval status and earnings section
  Widget _buildApprovalStatusSection() {
    final l10n = AppLocalizations.of(context)!;
    // Only show if there are timesheet entries
    if (_allTimesheetEntries.isEmpty) return const SizedBox.shrink();

    // Use the first entry for status tracking (all entries share the same approval status)
    final status = (_timesheetEntry?['status'] as String?) ?? 'pending';
    // final approvedBy = _timesheetEntry?['approved_by'] as String?; // Not currently used
    final approvedAt = _timesheetEntry?['approved_at'] as Timestamp?;
    final isEdited = _timesheetEntry?['is_edited'] as bool? ?? false;
    final editApproved = _timesheetEntry?['edit_approved'] as bool? ?? false;

    // Get hourly rate for display and calculation
    final hourlyRate = (widget.shift.hourlyRate > 0)
        ? widget.shift.hourlyRate
        : (_timesheetEntry?['hourly_rate'] as num?)?.toDouble() ?? 15.0;

    // Use actual payment from timesheet if available (saved during clock-out)
    // This ensures consistency between phone and website
    double earnings = 0.0;

    // Sum up payment_amount from all timesheet entries
    for (final entry in _allTimesheetEntries) {
      final paymentAmount = (entry['payment_amount'] as num?)?.toDouble() ??
          (entry['total_pay'] as num?)?.toDouble() ??
          0.0;
      earnings += paymentAmount;
    }

    // Billable hours (same rules as payroll / TeacherMetricsService / clock-out).
    final shiftPayrollMap = <String, dynamic>{
      'shift_start': Timestamp.fromDate(widget.shift.shiftStart),
      'shift_end': Timestamp.fromDate(widget.shift.shiftEnd),
    };
    var totalBillableHours = 0.0;
    for (final entry in _allTimesheetEntries) {
      final clockIn = entry['clock_in_time'] ?? entry['clock_in_timestamp'];
      final clockOut = entry['clock_out_timestamp'] ?? entry['clock_out_time'];
      if (clockIn is Timestamp && clockOut is Timestamp) {
        totalBillableHours += TeacherMetricsService.billableHoursForShiftClock(
          shift: shiftPayrollMap,
          clockIn: clockIn.toDate(),
          clockOut: clockOut.toDate(),
        );
      }
    }

    // If no payment found in timesheet (legacy data or not clocked out yet),
    // calculate from billable hours × rate (same basis as metrics dashboards).
    if (earnings == 0.0 && _allTimesheetEntries.isNotEmpty) {
      earnings = totalBillableHours * hourlyRate;
    }

    final totalSeconds = (totalBillableHours * 3600.0).round();

    // Format total time as HH:MM:SS for display
    final hours = totalSeconds ~/ 3600;
    final minutes = (totalSeconds % 3600) ~/ 60;
    final seconds = totalSeconds % 60;
    final formattedTime =
        '${hours.toString().padLeft(2, '0')}:${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';

    // Determine status display
    Color statusColor;
    IconData statusIcon;
    String statusText;
    String statusSubtitle = '';

    switch (status.toLowerCase()) {
      case 'approved':
        statusColor = const Color(0xFF10B981);
        statusIcon = Icons.check_circle;
        statusText = l10n.shiftStatusApproved;
        if (approvedAt != null) {
          statusSubtitle = l10n.shiftStatusApprovedOn(
            DateFormat('MMM d, yyyy').format(approvedAt.toDate()),
          );
        }
        break;
      case 'paid':
        statusColor = const Color(0xFF059669);
        statusIcon = Icons.payments;
        statusText = l10n.shiftStatusPaid;
        statusSubtitle = l10n.shiftStatusPaymentProcessed;
        break;
      case 'rejected':
        statusColor = const Color(0xFFEF4444);
        statusIcon = Icons.cancel;
        statusText = l10n.shiftStatusRejected;
        statusSubtitle = l10n.shiftStatusReviewResubmit;
        break;
      default: // pending
        statusColor = const Color(0xFFF59E0B);
        statusIcon = Icons.pending;
        statusText = l10n.shiftStatusPendingApproval;
        statusSubtitle = l10n.shiftStatusAwaitingAdminReview;
    }

    // Check for edit status
    if (isEdited && !editApproved) {
      statusColor = const Color(0xFF8B5CF6);
      statusIcon = Icons.edit_note;
      statusText = l10n.shiftStatusEditPending;
      statusSubtitle = l10n.shiftStatusEditAwaitingApproval;
    }

    return _buildSection(
      title: AppLocalizations.of(context)!.approvalEarnings,
      icon: Icons.verified,
      children: [
        // Time zone toggle (optional - for admin viewing)
        Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            Text(
              _useTeacherTimeZone ? l10n.shiftTime : l10n.localTime,
              style: GoogleFonts.inter(
                  fontSize: 12, color: const Color(0xFF64748B)),
            ),
            Switch(
              value: !_useTeacherTimeZone,
              activeColor: const Color(0xFF0386FF),
              onChanged: (val) {
                setState(() {
                  _useTeacherTimeZone = !val;
                });
              },
            ),
          ],
        ),
        const SizedBox(height: 12),
        // Status badge
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: statusColor.withOpacity(0.1),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: statusColor.withOpacity(0.3)),
          ),
          child: Row(
            children: [
              Icon(statusIcon, color: statusColor, size: 28),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      statusText,
                      style: GoogleFonts.inter(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: statusColor,
                      ),
                    ),
                    if (statusSubtitle.isNotEmpty)
                      Text(
                        statusSubtitle,
                        style: GoogleFonts.inter(
                          fontSize: 13,
                          color: statusColor.withOpacity(0.8),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        ),

        const SizedBox(height: 16),

        // Earnings card
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: [
                const Color(0xFF0386FF).withOpacity(0.1),
                const Color(0xFF10B981).withOpacity(0.1),
              ],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xFFE2E8F0)),
          ),
          child: Column(
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalizations.of(context)!.estimatedEarnings,
                        style: GoogleFonts.inter(
                          fontSize: 12,
                          color: const Color(0xFF64748B),
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '\$${earnings.toStringAsFixed(2)}',
                        style: GoogleFonts.inter(
                          fontSize: 28,
                          fontWeight: FontWeight.w800,
                          color: const Color(0xFF1E293B),
                        ),
                      ),
                    ],
                  ),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: (status == 'approved' || status == 'paid')
                          ? const Color(0xFF10B981).withOpacity(0.2)
                          : const Color(0xFFF59E0B).withOpacity(0.2),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Icon(
                      (status == 'approved' || status == 'paid')
                          ? Icons.check_circle
                          : Icons.schedule,
                      color: (status == 'approved' || status == 'paid')
                          ? const Color(0xFF10B981)
                          : const Color(0xFFF59E0B),
                      size: 28,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              const Divider(color: Color(0xFFE2E8F0)),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceAround,
                children: [
                  _buildEarningDetail(
                    label: AppLocalizations.of(context)!.shiftDetailsTimeworked,
                    value: formattedTime,
                    icon: Icons.access_time,
                  ),
                  _buildEarningDetail(
                    label: AppLocalizations.of(context)!.shiftDetailsRate,
                    value: l10n
                        .shiftHourlyRateValue(hourlyRate.toStringAsFixed(2)),
                    icon: Icons.attach_money,
                  ),
                  _buildEarningDetail(
                    label: AppLocalizations.of(context)!.status,
                    value: status == 'approved' || status == 'paid'
                        ? l10n.shiftStatusConfirmed
                        : l10n.shiftStatusPending,
                    icon: (status == 'approved' || status == 'paid')
                        ? Icons.verified
                        : Icons.pending,
                  ),
                ],
              ),
            ],
          ),
        ),

        // Manager notes if available
        if (_timesheetEntry != null &&
            _timesheetEntry!['manager_notes'] != null &&
            (_timesheetEntry!['manager_notes'] as String).isNotEmpty) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFF8FAFC),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFFE2E8F0)),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Icon(Icons.comment, size: 18, color: Color(0xFF64748B)),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalizations.of(context)!.managerNotes,
                        style: GoogleFonts.inter(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                          color: const Color(0xFF64748B),
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        _timesheetEntry!['manager_notes'] as String,
                        style: GoogleFonts.inter(
                          fontSize: 13,
                          color: const Color(0xFF1E293B),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Widget _buildEarningDetail({
    required String label,
    required String value,
    required IconData icon,
  }) {
    return Column(
      children: [
        Icon(icon, size: 18, color: const Color(0xFF64748B)),
        const SizedBox(height: 4),
        Text(
          value,
          style: GoogleFonts.inter(
            fontSize: 14,
            fontWeight: FontWeight.w600,
            color: const Color(0xFF1E293B),
          ),
        ),
        Text(
          label,
          style: GoogleFonts.inter(
            fontSize: 11,
            color: const Color(0xFF64748B),
          ),
        ),
      ],
    );
  }

  Widget _buildModificationHistorySection() {
    // Only show for admins and if shift was modified by teacher
    if (_modificationHistory == null || !_isAdmin) {
      return const SizedBox.shrink();
    }

    final originalStart =
        _modificationHistory!['original_start_time'] as Timestamp?;
    final originalEnd =
        _modificationHistory!['original_end_time'] as Timestamp?;
    final newStart = _modificationHistory!['new_start_time'] as Timestamp?;
    final newEnd = _modificationHistory!['new_end_time'] as Timestamp?;
    final reason =
        _modificationHistory!['teacher_modification_reason'] as String?;
    final modifiedAt =
        _modificationHistory!['teacher_modified_at'] as Timestamp?;
    final timezoneUsed =
        _modificationHistory!['timezone_used'] as String? ?? _displayTimezone;

    if (originalStart == null ||
        originalEnd == null ||
        newStart == null ||
        newEnd == null) {
      return const SizedBox.shrink();
    }

    // Convert times to display timezone
    final originalStartLocal = TimezoneUtils.convertToTimezone(
        originalStart.toDate(), _displayTimezone);
    final originalEndLocal =
        TimezoneUtils.convertToTimezone(originalEnd.toDate(), _displayTimezone);
    final newStartLocal =
        TimezoneUtils.convertToTimezone(newStart.toDate(), _displayTimezone);
    final newEndLocal =
        TimezoneUtils.convertToTimezone(newEnd.toDate(), _displayTimezone);

    return _buildSection(
      title: AppLocalizations.of(context)!.modificationHistory,
      icon: Icons.edit_note,
      children: [
        // Timezone selector for admins
        Row(
          children: [
            Expanded(
              child: Text(
                AppLocalizations.of(context)!.displayTimezone,
                style: GoogleFonts.inter(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFF64748B),
                ),
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 8),
              decoration: BoxDecoration(
                border: Border.all(color: const Color(0xFFE2E8F0)),
                borderRadius: BorderRadius.circular(6),
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  value: _displayTimezone,
                  isDense: true,
                  style: GoogleFonts.inter(fontSize: 12),
                  items: TimezoneUtils.getCommonTimezones().map((tz) {
                    return DropdownMenuItem<String>(
                      value: tz,
                      child: Text(tz, style: GoogleFonts.inter(fontSize: 12)),
                    );
                  }).toList(),
                  onChanged: (value) {
                    if (value != null) {
                      setState(() => _displayTimezone = value);
                    }
                  },
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),
        const Divider(),
        const SizedBox(height: 12),
        // Original times
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFFFEF2F2),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFFECACA)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.schedule, size: 16, color: Colors.red.shade700),
                  const SizedBox(width: 8),
                  Text(
                    AppLocalizations.of(context)!.originalSchedule,
                    style: GoogleFonts.inter(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: Colors.red.shade700,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                '${DateFormat('MMM d, h:mm a').format(originalStartLocal)} - ${DateFormat('h:mm a').format(originalEndLocal)}',
                style: GoogleFonts.inter(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                  color: const Color(0xFF1E293B),
                ),
              ),
              Text(
                '(${TimezoneUtils.getTimezoneAbbreviation(_displayTimezone)})',
                style: GoogleFonts.inter(
                  fontSize: 11,
                  color: const Color(0xFF64748B),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        // Arrow
        Center(
          child:
              Icon(Icons.arrow_downward, size: 20, color: Colors.blue.shade700),
        ),
        const SizedBox(height: 12),
        // New times
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: const Color(0xFFF0FDF4),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: const Color(0xFFBBF7D0)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(Icons.schedule, size: 16, color: Colors.green.shade700),
                  const SizedBox(width: 8),
                  Text(
                    AppLocalizations.of(context)!.modifiedSchedule,
                    style: GoogleFonts.inter(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: Colors.green.shade700,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                '${DateFormat('MMM d, h:mm a').format(newStartLocal)} - ${DateFormat('h:mm a').format(newEndLocal)}',
                style: GoogleFonts.inter(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                  color: const Color(0xFF1E293B),
                ),
              ),
              Text(
                '(${TimezoneUtils.getTimezoneAbbreviation(_displayTimezone)})',
                style: GoogleFonts.inter(
                  fontSize: 11,
                  color: const Color(0xFF64748B),
                ),
              ),
            ],
          ),
        ),
        if (reason != null && reason.isNotEmpty) ...[
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFF8FAFC),
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: const Color(0xFFE2E8F0)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(Icons.note, size: 16, color: Colors.orange.shade700),
                    const SizedBox(width: 8),
                    Text(
                      AppLocalizations.of(context)!.reason,
                      style: GoogleFonts.inter(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: Colors.orange.shade700,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  reason,
                  style: GoogleFonts.inter(
                    fontSize: 13,
                    color: const Color(0xFF1E293B),
                  ),
                ),
              ],
            ),
          ),
        ],
        if (modifiedAt != null) ...[
          const SizedBox(height: 8),
          Text(
            'Modified: ${DateFormat('MMM d, yyyy h:mm a').format(modifiedAt.toDate())}',
            style: GoogleFonts.inter(
              fontSize: 11,
              color: const Color(0xFF64748B),
              fontStyle: FontStyle.italic,
            ),
          ),
        ],
        const SizedBox(height: 8),
        Row(
          children: [
            Icon(Icons.public, size: 14, color: const Color(0xFF64748B)),
            const SizedBox(width: 4),
            Text(
              'Teacher used timezone: ${timezoneUsed}',
              style: GoogleFonts.inter(
                fontSize: 11,
                color: const Color(0xFF64748B),
                fontStyle: FontStyle.italic,
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildFormSection() {
    final isReportSubmitted = _formResponse != null;
    final currentUser = FirebaseAuth.instance.currentUser;
    // Check if current user is the teacher assigned to this shift
    final isTeacher =
        currentUser != null && currentUser.uid == widget.shift.teacherId;

    bool hasTimesheet = false;
    if (_timesheetEntry != null) {
      final clockOut = _timesheetEntry!['clock_out_time'] ??
          _timesheetEntry!['clock_out_timestamp'];
      hasTimesheet = clockOut != null;
    }

    if (isReportSubmitted) {
      // Show submitted form info
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFF0FDF4),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFFBBF7D0)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Icon(Icons.assignment_turned_in,
                    color: Color(0xFF15803D), size: 24),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalizations.of(context)!.classReportSubmitted,
                        style: GoogleFonts.inter(
                          fontWeight: FontWeight.w600,
                          color: const Color(0xFF15803D),
                        ),
                      ),
                      if (_formResponse!['reportedHours'] != null)
                        Text(
                          "Hours Logged: ${_formResponse!['reportedHours']} hrs",
                          style: GoogleFonts.inter(
                            fontSize: 13,
                            color: const Color(0xFF166534),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
            // Show form responses if available
            if (_formResponse!['responses'] != null) ...[
              const SizedBox(height: 12),
              const Divider(),
              const SizedBox(height: 8),
              ...(_formResponse!['responses'] as Map<String, dynamic>)
                  .entries
                  .map((entry) {
                if (entry.value == null || entry.value.toString().isEmpty) {
                  return const SizedBox.shrink();
                }
                return Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Text(
                    "${_formatFieldName(entry.key)}: ${entry.value}",
                    style: GoogleFonts.inter(
                        fontSize: 12, color: const Color(0xFF4B5563)),
                  ),
                );
              }).toList(),
            ],
          ],
        ),
      );
    } else if (hasTimesheet) {
      // Shift done but no report - show button to fill the ACTUAL form from database
      return Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: const Color(0xFFFEF3C7),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFFFCD34D)),
        ),
        child: Column(
          children: [
            Row(
              children: [
                const Icon(Icons.warning_amber_rounded,
                    color: Color(0xFFD97706), size: 24),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    AppLocalizations.of(context)!.classReportNotSubmitted,
                    style: GoogleFonts.inter(
                      fontWeight: FontWeight.w600,
                      color: const Color(0xFFD97706),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (isTeacher)
              SizedBox(
                width: double.infinity,
                child: ElevatedButton.icon(
                  onPressed: () async {
                    final timesheetId = _timesheetEntry!['id'];
                    final shiftId = widget.shift.id;

                    // Use new template system (Daily Class Report from form_templates)
                    final template =
                        await FormTemplateService.getActiveDailyTemplate();
                    if (template == null) {
                      if (mounted) {
                        ScaffoldMessenger.of(context).showSnackBar(
                          SnackBar(
                            content: Text(AppLocalizations.of(context)!
                                .formNotFoundPleaseContactAdmin),
                            backgroundColor: Colors.red,
                          ),
                        );
                      }
                      return;
                    }

                    if (mounted) {
                      Navigator.pop(context); // Close the dialog first
                      Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (context) => FormScreen(
                            template: template,
                            timesheetId: timesheetId,
                            shiftId: shiftId,
                          ),
                        ),
                      ).then((_) {
                        widget.onRefresh?.call();
                      });
                    }
                  },
                  icon: const Icon(Icons.assignment),
                  label: Text(AppLocalizations.of(context)!.fillClassReportNow),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xFFD97706),
                    foregroundColor: Colors.white,
                    padding: const EdgeInsets.symmetric(vertical: 12),
                    shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(8)),
                  ),
                ),
              ),
          ],
        ),
      );
    } else {
      // Missed shift case - no timesheet entry, but can still fill form
      final shiftStatus = _liveShift?.status ?? widget.shift.status;
      final isMissed = shiftStatus == ShiftStatus.missed;

      if (isMissed) {
        final isStrictPolicy =
            AuditPolicyConstants.isShiftAfterStrictPolicy(
                widget.shift.shiftStart);

        if (isStrictPolicy) {
          final reschedStatus = _rescheduleRequest?['status'] as String?;
          if (reschedStatus == 'pending') {
            final start =
                (_rescheduleRequest!['proposed_start'] as Timestamp?)?.toDate();
            final dateStr = start != null
                ? DateFormat('EEE, MMM d, yyyy • h:mm a').format(start)
                : '';
            return Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: const Color(0xFFFEF3C7),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFFDE68A)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.hourglass_top,
                      color: Color(0xFFD97706), size: 24),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)!.makeupRequestPending,
                          style: GoogleFonts.inter(
                            fontWeight: FontWeight.w600,
                            color: const Color(0xFF92400E),
                          ),
                        ),
                        if (dateStr.isNotEmpty) ...[
                          const SizedBox(height: 4),
                          Text(
                            dateStr,
                            style: GoogleFonts.inter(
                              fontSize: 13,
                              color: const Color(0xFFB45309),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            );
          } else if (reschedStatus == 'approved') {
            final approvedStart =
                (_rescheduleRequest!['approved_start'] as Timestamp?)?.toDate();
            return Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: const Color(0xFFDCFCE7),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFFBBF7D0)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.check_circle_outline,
                      color: Color(0xFF15803D), size: 24),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)!
                              .makeupRequestApprovedStatus,
                          style: GoogleFonts.inter(
                            fontWeight: FontWeight.w600,
                            color: const Color(0xFF15803D),
                          ),
                        ),
                        if (approvedStart != null) ...[
                          const SizedBox(height: 4),
                          Text(
                            AppLocalizations.of(context)!
                                .makeupRequestScheduledFor(
                                    DateFormat('EEE, MMM d, yyyy • h:mm a')
                                        .format(approvedStart)),
                            style: GoogleFonts.inter(
                              fontSize: 13,
                              color: const Color(0xFF166534),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            );
          }

          final declineReason = reschedStatus == 'declined'
              ? (_rescheduleRequest!['decline_reason'] as String? ?? '').trim()
              : '';

          return Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFFEFF6FF),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFBFDBFE)),
            ),
            child: Column(
              children: [
                if (reschedStatus == 'declined') ...[
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFFEF2F2),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: const Color(0xFFFECACA)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)!
                              .makeupRequestDeclinedStatus,
                          style: GoogleFonts.inter(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: const Color(0xFF991B1B),
                          ),
                        ),
                        if (declineReason.isNotEmpty) ...[
                          const SizedBox(height: 2),
                          Text(
                            AppLocalizations.of(context)!
                                .makeupRequestDeclinedReason(declineReason),
                            style: GoogleFonts.inter(
                              fontSize: 12,
                              color: const Color(0xFFB91C1C),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                ],
                Row(
                  children: [
                    const Icon(Icons.info_outline,
                        color: Color(0xFF1D4ED8), size: 24),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppLocalizations.of(context)!
                                .requestMakeupClassTitle,
                            style: GoogleFonts.inter(
                              fontWeight: FontWeight.w600,
                              color: const Color(0xFF1D4ED8),
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            AppLocalizations.of(context)!
                                .missedShiftNeedsMakeupNotice,
                            style: GoogleFonts.inter(
                              fontSize: 13,
                              color: const Color(0xFF1E40AF),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                if (isTeacher)
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      onPressed: () async {
                        final result = await showDialog<bool>(
                          context: context,
                          builder: (ctx) => RescheduleRequestDialog(
                            shift: _liveShift ?? widget.shift,
                          ),
                        );
                        if (result == true) {
                          _loadDetails();
                          widget.onRefresh?.call();
                        }
                      },
                      icon: const Icon(Icons.sync),
                      label: Text(
                          AppLocalizations.of(context)!.requestMakeupClass),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF0386FF),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(8)),
                      ),
                    ),
                  ),
              ],
            ),
          );
        }

        // Check if form already submitted for this missed shift (legacy pre-cutoff)
        final hasForm = _formResponse != null;

        if (hasForm) {
          // Form already submitted for missed shift
          return Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFFDCFCE7),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFBBF7D0)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Icon(Icons.assignment_turned_in,
                        color: Color(0xFF15803D), size: 24),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppLocalizations.of(context)!
                                .classReportSubmittedMissedShift,
                            style: GoogleFonts.inter(
                              fontWeight: FontWeight.w600,
                              color: const Color(0xFF15803D),
                            ),
                          ),
                          if (_formResponse!['reportedHours'] != null)
                            Text(
                              "Hours Logged: ${_formResponse!['reportedHours']} hrs",
                              style: GoogleFonts.inter(
                                fontSize: 13,
                                color: const Color(0xFF166534),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
                // Show form responses if available
                if (_formResponse!['responses'] != null) ...[
                  const SizedBox(height: 12),
                  const Divider(),
                  const SizedBox(height: 8),
                  ...(_formResponse!['responses'] as Map<String, dynamic>)
                      .entries
                      .map((entry) {
                    if (entry.value == null || entry.value.toString().isEmpty) {
                      return const SizedBox.shrink();
                    }
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text(
                        "${_formatFieldName(entry.key)}: ${entry.value}",
                        style: GoogleFonts.inter(
                            fontSize: 12, color: const Color(0xFF4B5563)),
                      ),
                    );
                  }).toList(),
                ],
              ],
            ),
          );
        } else {

          // Legacy pre-cutoff: show button to fill form
          return Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFFFEF3C7),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFFFCD34D)),
            ),
            child: Column(
              children: [
                Row(
                  children: [
                    const Icon(Icons.warning_amber_rounded,
                        color: Color(0xFFD97706), size: 24),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppLocalizations.of(context)!
                                .missedShiftClassReportRequired,
                            style: GoogleFonts.inter(
                              fontWeight: FontWeight.w600,
                              color: const Color(0xFFD97706),
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            AppLocalizations.of(context)!
                                .thisShiftWasMissedPleaseFill,
                            style: GoogleFonts.inter(
                              fontSize: 13,
                              color: const Color(0xFF92400E),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                if (isTeacher)
                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      onPressed: () async {
                        final shiftId = widget.shift.id;

                        // Use new template system (Daily Class Report from form_templates)
                        final template =
                            await FormTemplateService.getActiveDailyTemplate();
                        if (template == null) {
                          if (mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                content: Text(AppLocalizations.of(context)!
                                    .formNotFoundPleaseContactAdmin),
                                backgroundColor: Colors.red,
                              ),
                            );
                          }
                          return;
                        }

                        if (mounted) {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (context) => FormScreen(
                                template: template,
                                timesheetId:
                                    null, // No timesheet for missed shift
                                shiftId: shiftId,
                              ),
                            ),
                          ).then((_) {
                            _loadDetails();
                            widget.onRefresh?.call();
                          });
                        }
                      },
                      icon: const Icon(Icons.assignment),
                      label: Text(
                          AppLocalizations.of(context)!.fillClassReportNow),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFFD97706),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 12),
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(8)),
                      ),
                    ),
                  ),
              ],
            ),
          );
        }
      }
    }

    return const SizedBox.shrink();
  }

  String _formatFieldName(String fieldName) {
    // Check if we have a simplified label for this field ID
    if (_simplifiedLabels.containsKey(fieldName)) {
      return _simplifiedLabels[fieldName]!;
    }

    // Fallback to formatting the key if it's not in our map
    return fieldName
        .replaceAll('_', ' ')
        .split(' ')
        .map((word) => word.isNotEmpty
            ? '${word[0].toUpperCase()}${word.substring(1)}'
            : '')
        .join(' ');
  }

  Widget _buildIssueReports() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 20),
        _buildSection(
          title: AppLocalizations.of(context)!.reportedIssues,
          icon: Icons.report_problem,
          children: _issueReports.map((report) {
            final reportedAt = (report['reported_at'] as Timestamp).toDate();
            final type = report['issue_type'] ?? 'General Issue';
            final desc = report['description'] ?? 'No description';
            final status = report['status'] ?? 'open';

            return Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.red.withOpacity(0.05),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.red.withOpacity(0.2)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        type,
                        style: GoogleFonts.inter(
                          fontWeight: FontWeight.w600,
                          color: Colors.red[700],
                          fontSize: 13,
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color:
                              status == 'resolved' ? Colors.green : Colors.red,
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: Text(
                          status.toUpperCase(),
                          style: GoogleFonts.inter(
                            fontSize: 10,
                            color: Colors.white,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    desc,
                    style:
                        GoogleFonts.inter(fontSize: 13, color: Colors.black87),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Reported: ${DateFormat('MMM d, h:mm a').format(reportedAt)}',
                    style: GoogleFonts.inter(
                        fontSize: 11, color: Colors.grey[600]),
                  ),
                ],
              ),
            );
          }).toList(),
        ),
      ],
    );
  }

  Widget _buildSection({
    required String title,
    required IconData icon,
    required List<Widget> children,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(icon, size: 16, color: const Color(0xFF64748B)),
            const SizedBox(width: 8),
            Text(
              title,
              style: GoogleFonts.inter(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: const Color(0xFF64748B),
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: const Color(0xFFF8FAFC),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xFFE2E8F0)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: children,
          ),
        ),
      ],
    );
  }

  String _localizedShiftStatusLabel(ShiftStatus status, AppLocalizations l10n) {
    switch (status) {
      case ShiftStatus.scheduled:
        return l10n.shiftStatusScheduled;
      case ShiftStatus.active:
        return l10n.shiftStatusActive;
      case ShiftStatus.completed:
        return l10n.shiftStatusCompleted;
      case ShiftStatus.partiallyCompleted:
        return l10n.shiftStatusPartiallyCompleted;
      case ShiftStatus.fullyCompleted:
        return l10n.shiftStatusFullyCompleted;
      case ShiftStatus.missed:
        return l10n.shiftStatusMissed;
      case ShiftStatus.cancelled:
        return l10n.shiftStatusCancelled;
    }
  }

  String _localizeDetailLabel(String label, AppLocalizations l10n) {
    switch (label) {
      case 'Date':
        return l10n.shiftDetailDate;
      case 'Time':
        return l10n.shiftDetailTime;
      case 'Duration':
        return l10n.shiftDetailDuration;
      case 'Subject':
        return l10n.shiftDetailSubject;
      case 'Hourly Rate':
        return l10n.shiftDetailHourlyRate;
      case 'Notes':
        return l10n.shiftDetailNotes;
      case 'Teacher':
        return l10n.shiftDetailTeacher;
      case 'Total Worked':
        return l10n.shiftDetailTotalWorked;
      case 'Clock In':
        return l10n.shiftDetailClockIn;
      case 'Clock Out':
        return l10n.shiftDetailClockOut;
      default:
        return label;
    }
  }

  Widget _detailRow(String label, String value) {
    final l10n = AppLocalizations.of(context)!;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 100,
            child: Text(
              _localizeDetailLabel(label, l10n),
              style: GoogleFonts.inter(
                fontSize: 13,
                color: const Color(0xFF64748B),
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w500,
                color: const Color(0xFF1E293B),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFooterActions() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: const BoxDecoration(
        color: Color(0xFFF8FAFC),
        border: Border(top: BorderSide(color: Color(0xFFE2E8F0))),
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(20)),
      ),
      child: Row(
        children: [
          // Close button
          Expanded(
            child: OutlinedButton(
              onPressed: () => Navigator.pop(context),
              style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(vertical: 14),
                shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(10)),
                side: const BorderSide(color: Color(0xFFE2E8F0)),
              ),
              child: Text(
                AppLocalizations.of(context)!.commonClose,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xFF64748B),
                ),
              ),
            ),
          ),

          // Video call button (LiveKit - available if user has permission)
          if (_canJoinFromMobile &&
              (_liveShift?.hasVideoCall == true ||
                  widget.shift.hasVideoCall)) ...[
            const SizedBox(width: 8),
            _buildVideoCallButton(),
          ],

          // Clock In/Out or Claim button
          if (_canClockInNow &&
              !_isActive &&
              !(_liveShift ?? widget.shift).isPublished) ...[
            const SizedBox(width: 12),
            Expanded(
              flex: 2,
              child: ElevatedButton.icon(
                onPressed: _isClockingIn ? null : _handleClockIn,
                icon: _isClockingIn
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.login),
                label: Text(
                  _isClockingIn ? "Clocking In..." : "Clock In",
                  style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF10B981),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10)),
                ),
              ),
            ),
          ] else if (_isActive) ...[
            const SizedBox(width: 12),
            Expanded(
              flex: 2,
              child: ElevatedButton.icon(
                onPressed: _isClockingOut ? null : _handleClockOut,
                icon: _isClockingOut
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.logout),
                label: Text(
                  _isClockingOut ? "Clocking Out..." : "Clock Out",
                  style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFFEF4444),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10)),
                ),
              ),
            ),
          ] else if (_isUpcoming &&
              !(_liveShift ?? widget.shift).isPublished) ...[
            const SizedBox(width: 12),
            Expanded(
              flex: 2,
              child: ElevatedButton.icon(
                onPressed: null, // Disabled
                icon: const Icon(Icons.schedule),
                label: Text(
                  AppLocalizations.of(context)!.clockInNotYet,
                  style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF94A3B8),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10)),
                ),
              ),
            ),
          ] else if (_shouldOfferClaimShift) ...[
            const SizedBox(width: 12),
            Expanded(
              flex: 2,
              child: ElevatedButton.icon(
                onPressed: () {
                  if (widget.onClaimShift != null) {
                    Navigator.pop(context);
                    widget.onClaimShift?.call();
                  } else {
                    // Fallback for when dialog is opened from elsewhere but shift is published
                    _handleClaimShiftFromDetails();
                  }
                },
                icon: const Icon(Icons.add_task),
                label: Text(
                  AppLocalizations.of(context)!.claimShift,
                  style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                ),
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF10B981),
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(vertical: 14),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10)),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
