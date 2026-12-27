import 'package:alluwalacademyadmin/features/shift_management/widgets/past_class_dialog.dart';
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'dart:async';
import 'dart:math' as math;
import 'package:syncfusion_flutter_calendar/calendar.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:syncfusion_flutter_datagrid/datagrid.dart';
import 'package:syncfusion_flutter_core/theme.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:intl/intl.dart';
import 'package:alluwalacademyadmin/features/shift_management/models/teaching_shift.dart';
import 'package:alluwalacademyadmin/features/shift_management/enums/shift_enums.dart';
import '../../../core/models/employee_model.dart';
import '../../../core/services/class_video_service.dart';
import 'package:alluwalacademyadmin/features/shift_management/models/subject.dart';
import 'package:alluwalacademyadmin/features/shift_management/services/shift_service.dart';
import 'package:alluwalacademyadmin/features/shift_management/services/subject_service.dart';
import '../../../core/services/user_role_service.dart';
import '../../../core/services/web_app_stability_service.dart';
import '../../../core/utils/performance_logger.dart';
import '../../../core/utils/app_search.dart';
import '../../../core/utils/timezone_utils.dart';
import '../widgets/create_shift_dialog.dart';
import '../widgets/teacher_shift_calendar.dart';
import '../widgets/compact_shift_header.dart';
import '../widgets/weekly_schedule_grid.dart';
import '../widgets/quick_edit_shift_popup.dart';
import '../widgets/bulk_edit_shift_dialog.dart';
import '../widgets/bulk_recording_permission_dialog.dart';
import '../widgets/shift_edit_options_dialog.dart';
import '../widgets/shift_filter_panel.dart';
import '../../settings/pay_settings_dialog.dart';
import '../widgets/shift_details_dialog.dart';
import '../widgets/subject_management_dialog.dart';
import '../widgets/template_management_dialog.dart';
import 'pause_requests_screen.dart';
import 'reschedule_requests_screen.dart';

import 'package:alluwalacademyadmin/core/utils/app_logger.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';

enum _DeleteShiftScope {
  single,
  thisAndFuture,
}

class ShiftManagementScreen extends StatefulWidget {
  const ShiftManagementScreen({super.key});

  @override
  State<ShiftManagementScreen> createState() => _ShiftManagementScreenState();
}

class _ShiftManagementScreenState extends State<ShiftManagementScreen>
    with TickerProviderStateMixin {
  late TabController _tabController;
  final GlobalKey<SfDataGridState> _dataGridKey = GlobalKey<SfDataGridState>();
  final ScrollController _pageScrollController = ScrollController();

  List<TeachingShift> _allShifts = [];
  List<TeachingShift> _todayShifts = [];
  List<TeachingShift> _upcomingShifts = [];
  List<TeachingShift> _activeShifts = [];

  Map<String, dynamic> _shiftStats = {};
  bool _isLoading = true;
  bool _isAdmin = false;
  String? _currentUserId;
  bool _isCalendarView = false; // Admin can toggle Grid/Week view

  // Bulk selection state
  final Set<String> _selectedShiftIds = {};
  bool _isSelectionMode = false;

  // Teacher deletion state
  List<Employee> _availableTeachers = [];
  List<Employee> _availableLeaders = []; // NEW: For leader schedules
  Map<String, String> _teacherEmailToIdMap = {}; // email -> document ID
  String? _selectedTeacherForDeletion;

  // Search functionality
  String _searchQuery = '';
  final TextEditingController _searchController = TextEditingController();

  // Advanced filter state
  bool _filtersExpanded = false;
  List<Employee> _availableStudents = [];
  List<Subject> _availableSubjects = [];
  String? _selectedTeacherFilter;
  String? _selectedStudentFilter;
  String? _selectedSubjectFilter;
  DateTimeRange? _dateRangeFilter;
  TimeOfDay? _timeRangeStart;
  TimeOfDay? _timeRangeEnd;
  ShiftStatus? _statusFilter;

  // NEW: Week navigation and view state
  DateTime _currentWeekStart =
      DateTime.now().subtract(Duration(days: DateTime.now().weekday - 1));
  String _viewMode =
      'grid'; // 'list', 'grid', 'week' - default to grid for ConnectTeam style
  String _scheduleTypeFilter = 'all'; // 'all', 'teachers', 'leaders'

  // Filtered shifts
  List<TeachingShift> _filteredAllShifts = [];
  List<TeachingShift> _filteredTodayShifts = [];
  List<TeachingShift> _filteredUpcomingShifts = [];
  List<TeachingShift> _filteredActiveShifts = [];

  // Payment cache: shiftId -> actual payment amount from timesheet
  Map<String, double> _shiftPayments = {};
  StreamSubscription<List<TeachingShift>>? _shiftsSubscription;

  bool _isPaymentLoadInProgress = false;
  List<String>? _pendingPaymentShiftIds;
  int? _inFlightPaymentsHash;
  int _shiftLoadGeneration = 0;
  bool _isHydratingAllWebShifts = false;
  int _hydratedAdminShiftCount = 0;
  int? _adminShiftTotalCount;
  static const Duration _webShiftLoadTimeout = Duration(seconds: 25);
  static const Duration _webShiftCountTimeout = Duration(seconds: 8);
  static const Duration _webShiftPageLoadTimeout = Duration(seconds: 20);
  static const int _webShiftLookbackDays = 90;
  static const int _webShiftLookaheadDays = 120;
  static const int _webShiftHydrationPageSize = 150;
  static const int _maxImmediatePaymentShiftLoads = 250;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 4, vsync: this);
    _tabController.addListener(_handleShiftTabChanged);
    _initializeUserRole();
  }

  Future<void> _initializeUserRole({int retryCount = 0}) async {
    const maxRetries = 15;
    const retryDelay = Duration(milliseconds: 600);
    const initialDelay = Duration(milliseconds: 400);

    try {
      final currentUser = FirebaseAuth.instance.currentUser;
      if (currentUser == null) {
        throw Exception('No authenticated user');
      }

      // Give dashboard/listener time to prime role cache on first run (e.g. when built with IndexedStack).
      if (retryCount == 0) {
        await Future.delayed(initialDelay);
        if (!mounted) return;
      }

      final role = await UserRoleService.getCurrentUserRole();
      final availableRoles = await UserRoleService.getAvailableRoles();
      // Grant admin access if current role is admin OR if user has admin among available roles (dual admin+teacher)
      final isAdminByRole = role?.toLowerCase() == 'admin' ||
          role?.toLowerCase() == 'super_admin';
      final hasAdminAvailable = availableRoles.any((r) =>
          r.toLowerCase() == 'admin' || r.toLowerCase() == 'super_admin');
      final isAdmin = isAdminByRole || hasAdminAvailable;

      AppLogger.debug(
          'ShiftManagement: User ${currentUser.uid} - role=$role, availableRoles=$availableRoles, isAdmin=$isAdmin');

      // Role/data may not be loaded yet (e.g. just after login). Retry before showing Access Restricted.
      if (availableRoles.isEmpty && role == null && retryCount < maxRetries) {
        await Future.delayed(retryDelay);
        if (mounted) _initializeUserRole(retryCount: retryCount + 1);
        return;
      }

      // Before showing Access Restricted, force one fresh read (bypass cache) in case cache was stale.
      if (!isAdmin && availableRoles.isEmpty && role == null) {
        UserRoleService.clearCache();
        final freshRole = await UserRoleService.getCurrentUserRole();
        final freshRoles = await UserRoleService.getAvailableRoles();
        final freshAdmin = freshRole?.toLowerCase() == 'admin' ||
            freshRole?.toLowerCase() == 'super_admin' ||
            freshRoles.any((r) =>
                r.toLowerCase() == 'admin' || r.toLowerCase() == 'super_admin');
        if (freshAdmin && mounted) {
          setState(() {
            _currentUserId = currentUser.uid;
            _isAdmin = true;
          });
          await _loadInitialAdminData();
          return;
        }
      }

      if (mounted) {
        setState(() {
          _currentUserId = currentUser.uid;
          _isAdmin = isAdmin;
        });

        if (!_isAdmin) {
          // This screen is admin-only; avoid querying admin-only collections when not authorized.
          setState(() => _isLoading = false);
          return;
        }

        await _loadInitialAdminData();
      }
    } catch (e) {
      AppLogger.error('Error initializing user role: $e');
      if (mounted) {
        setState(() {
          _isLoading = false;
        });
      }
    }
  }

  @override
  void dispose() {
    _shiftsSubscription?.cancel();
    _tabController.removeListener(_handleShiftTabChanged);
    _tabController.dispose();
    _searchController.dispose();
    _pageScrollController.dispose();
    super.dispose();
  }

  Future<void> _loadInitialAdminData() async {
    final futures = <Future>[
      _loadShiftData(),
      _loadSubjects(),
      _loadTeachers(),
      _loadLeaders(),
      _loadStudents(),
    ];

    await Future.wait(futures);
    if (!kIsWeb) {
      await _loadShiftStatistics();
    }
  }

  DateTimeRange? _webShiftQueryRange() {
    if (!kIsWeb) return null;
    if (_isAdmin) return null;
    final now = DateTime.now();
    final start = DateTime(now.year, now.month, now.day)
        .subtract(const Duration(days: _webShiftLookbackDays));
    final end = DateTime(now.year, now.month, now.day)
        .add(const Duration(days: _webShiftLookaheadDays + 1));
    return DateTimeRange(start: start, end: end);
  }

  DateTimeRange _currentWeekQueryRange() {
    final start = DateTime(
      _currentWeekStart.year,
      _currentWeekStart.month,
      _currentWeekStart.day,
    );
    return DateTimeRange(start: start, end: start.add(const Duration(days: 7)));
  }

  void _applyLoadedShiftData(
    List<TeachingShift> shifts,
    String opId, {
    required String source,
  }) {
    if (!mounted) return;
    final stateStopwatch = Stopwatch()..start();
    setState(() {
      _allShifts = shifts;
      _categorizeShifts();
      _shiftStats = _buildShiftStatsFromLoadedShifts();
      _isLoading = false;
    });
    stateStopwatch.stop();
    PerformanceLogger.checkpoint(opId, 'state_updated', metadata: {
      'source': source,
      'set_state_time_ms': stateStopwatch.elapsedMilliseconds,
      'all_shifts': _allShifts.length,
    });
    WebAppStabilityService.instance.pokeFirestoreActivity();
  }

  List<TeachingShift> _sortedMergedShifts(
    Map<String, TeachingShift> shiftsById,
  ) {
    return shiftsById.values.toList(growable: false)
      ..sort((a, b) => a.shiftStart.compareTo(b.shiftStart));
  }

  void _setAdminShiftHydrationProgress({
    required bool isHydrating,
    required int loadedCount,
    int? totalCount,
  }) {
    if (!mounted) return;
    setState(() {
      _isHydratingAllWebShifts = isHydrating;
      _hydratedAdminShiftCount = loadedCount;
      if (totalCount != null || !isHydrating) {
        _adminShiftTotalCount = totalCount;
      }
    });
  }

  List<TeachingShift> _shiftsInCurrentWeek(List<TeachingShift> shifts) {
    final weekEnd = _currentWeekStart.add(const Duration(days: 6));
    return shifts.where((shift) {
      final shiftDate = DateTime(
        shift.shiftStart.year,
        shift.shiftStart.month,
        shift.shiftStart.day,
      );
      return shiftDate
              .isAfter(_currentWeekStart.subtract(const Duration(days: 1))) &&
          shiftDate.isBefore(weekEnd.add(const Duration(days: 1)));
    }).toList(growable: false);
  }

  List<TeachingShift> _currentFilteredShiftsForPayments() {
    switch (_tabController.index) {
      case 0:
        return _filteredAllShifts;
      case 1:
        return _filteredTodayShifts;
      case 2:
        return _filteredUpcomingShifts;
      case 3:
        return _filteredActiveShifts;
      default:
        return _filteredAllShifts;
    }
  }

  List<TeachingShift> _paymentLoadScopeForCurrentView() {
    final shifts = _currentFilteredShiftsForPayments();
    if (shifts.isEmpty) return const <TeachingShift>[];

    if (_viewMode == 'grid') {
      return _shiftsInCurrentWeek(shifts);
    }

    if (_isCalendarView || _viewMode == 'week') {
      return const <TeachingShift>[];
    }

    if (shifts.length <= _maxImmediatePaymentShiftLoads) {
      return shifts;
    }

    final now = DateTime.now();
    final recentStart = DateTime(now.year, now.month, now.day)
        .subtract(const Duration(days: 7));
    final nearTermShifts = shifts
        .where((shift) => !shift.shiftStart.isBefore(recentStart))
        .take(_maxImmediatePaymentShiftLoads)
        .toList(growable: false);
    if (nearTermShifts.isNotEmpty) {
      return nearTermShifts;
    }

    return shifts.reversed
        .take(_maxImmediatePaymentShiftLoads)
        .toList(growable: false);
  }

  void _requestCurrentViewPaymentsLoad({required String emissionOpId}) {
    final scopedShifts = _paymentLoadScopeForCurrentView();
    if (scopedShifts.isEmpty) {
      PerformanceLogger.checkpoint(emissionOpId, 'payments_load_skipped',
          metadata: {'reason': 'no_visible_payment_scope'});
      return;
    }

    _requestPaymentsLoad(scopedShifts, emissionOpId: emissionOpId);
  }

  void _queueCurrentViewPaymentRefresh(String reason) {
    if (!mounted || _isLoading) return;
    final opId = PerformanceLogger.newOperationId(
        'ShiftManagementScreen._queueCurrentViewPaymentRefresh');
    PerformanceLogger.startTimer(opId, metadata: {
      'reason': reason,
      'view_mode': _viewMode,
      'tab_index': _tabController.index,
    });
    _requestCurrentViewPaymentsLoad(emissionOpId: opId);
    PerformanceLogger.endTimer(opId, metadata: {
      'reason': reason,
      'view_mode': _viewMode,
      'tab_index': _tabController.index,
    });
  }

  void _handleShiftTabChanged() {
    if (_tabController.indexIsChanging || !mounted) return;
    setState(() {});
    if (_viewMode == 'list') {
      _queueCurrentViewPaymentRefresh('tab_changed');
    }
  }

  Map<String, dynamic> _buildShiftStatsFromLoadedShifts() {
    return {
      'total_shifts': _allShifts.length,
      'scheduled_shifts':
          _allShifts.where((s) => s.status == ShiftStatus.scheduled).length,
      'active_shifts':
          _allShifts.where((s) => s.status == ShiftStatus.active).length,
      'completed_shifts': _allShifts
          .where((s) =>
              s.status == ShiftStatus.completed ||
              s.status == ShiftStatus.partiallyCompleted ||
              s.status == ShiftStatus.fullyCompleted)
          .length,
      'missed_shifts':
          _allShifts.where((s) => s.status == ShiftStatus.missed).length,
      'today_shifts': _todayShifts.length,
      'upcoming_shifts': _upcomingShifts.length,
    };
  }

  void _requestPaymentsLoad(List<TeachingShift> shifts,
      {required String emissionOpId}) {
    final shiftIds = shifts.map((s) => s.id).toList(growable: false);
    final requestHash = Object.hashAll(shiftIds);

    if (_isPaymentLoadInProgress && _inFlightPaymentsHash == requestHash) {
      _pendingPaymentShiftIds = null;
      return;
    }

    _pendingPaymentShiftIds = shiftIds;
    PerformanceLogger.checkpoint(emissionOpId, 'payments_load_queued',
        metadata: {'shift_count': shiftIds.length});

    if (!_isPaymentLoadInProgress) {
      _processPendingPaymentsQueue();
    }
  }

  Future<void> _processPendingPaymentsQueue() async {
    if (_isPaymentLoadInProgress) return;
    _isPaymentLoadInProgress = true;

    try {
      while (_pendingPaymentShiftIds != null) {
        final shiftIds = _pendingPaymentShiftIds!;
        _pendingPaymentShiftIds = null;
        _inFlightPaymentsHash = Object.hashAll(shiftIds);

        final paymentsOpId = PerformanceLogger.newOperationId(
            'ShiftManagementScreen._loadPayments');
        PerformanceLogger.startTimer(paymentsOpId, metadata: {
          'shift_count': shiftIds.length,
        });

        try {
          final paymentMap =
              await ShiftService.getActualPaymentsForShifts(shiftIds);

          // Keep only non-zero actual payments so UI can fall back to scheduled
          // payments using: shiftPayments[shift.id] ?? shift.totalPayment
          final actualPayments = <String, double>{};
          for (final entry in paymentMap.entries) {
            if (entry.value != 0.0) {
              actualPayments[entry.key] = entry.value;
            }
          }

          PerformanceLogger.endTimer(paymentsOpId, metadata: {
            'payment_count': actualPayments.length,
          });

          if (mounted) {
            setState(() => _shiftPayments = actualPayments);
          }
        } catch (e) {
          AppLogger.error('Error loading payments in background: $e');
          PerformanceLogger.endTimer(paymentsOpId, metadata: {
            'error': e.toString(),
          });
        }
      }
    } finally {
      _isPaymentLoadInProgress = false;
      _inFlightPaymentsHash = null;
    }
  }

  Future<void> _hydrateAllAdminWebShifts(int loadGeneration) async {
    final opId = PerformanceLogger.newOperationId(
        'ShiftManagementScreen._hydrateAllAdminWebShifts');
    PerformanceLogger.startTimer(opId, metadata: {
      'page_size': _webShiftHydrationPageSize,
      'load_generation': loadGeneration,
    });

    final shiftsById = <String, TeachingShift>{
      for (final shift in _allShifts) shift.id: shift,
    };
    ShiftFetchPage? previousPage;
    var pageCount = 0;
    var fetchedCount = 0;

    try {
      int? totalCount;
      try {
        totalCount = await ShiftService.fetchAllShiftsCount()
            .timeout(_webShiftCountTimeout);
      } catch (e) {
        AppLogger.warning('ShiftManagement: shift count unavailable: $e');
      }
      if (mounted && loadGeneration == _shiftLoadGeneration) {
        _setAdminShiftHydrationProgress(
          isHydrating: true,
          loadedCount: shiftsById.length,
          totalCount: totalCount,
        );
      }

      while (mounted && loadGeneration == _shiftLoadGeneration) {
        final page = await ShiftService.fetchAllShiftsPage(
          limit: _webShiftHydrationPageSize,
          startAfterDocument: previousPage?.lastDocument,
        ).timeout(_webShiftPageLoadTimeout);

        pageCount++;
        fetchedCount += page.shifts.length;
        for (final shift in page.shifts) {
          shiftsById[shift.id] = shift;
        }

        if (!mounted || loadGeneration != _shiftLoadGeneration) {
          PerformanceLogger.endTimer(opId, metadata: {
            'reason': 'stale_or_unmounted',
            'pages': pageCount,
            'fetched_count': fetchedCount,
            'merged_count': shiftsById.length,
          });
          return;
        }

        _applyLoadedShiftData(
          _sortedMergedShifts(shiftsById),
          opId,
          source: 'admin_full_hydration_page',
        );
        _setAdminShiftHydrationProgress(
          isHydrating: page.hasMore,
          loadedCount: shiftsById.length,
          totalCount: totalCount,
        );
        _requestCurrentViewPaymentsLoad(emissionOpId: opId);
        PerformanceLogger.checkpoint(opId, 'page_loaded', metadata: {
          'page': pageCount,
          'page_shift_count': page.shifts.length,
          'fetched_count': fetchedCount,
          'merged_count': shiftsById.length,
          'has_more': page.hasMore,
        });

        if (!page.hasMore || page.lastDocument == null) break;
        previousPage = page;
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }

      PerformanceLogger.endTimer(opId, metadata: {
        'pages': pageCount,
        'fetched_count': fetchedCount,
        'merged_count': shiftsById.length,
        'total_count': totalCount,
      });
    } catch (e) {
      AppLogger.warning(
        'ShiftManagement: background full shift hydration did not finish: $e',
      );
      if (mounted && loadGeneration == _shiftLoadGeneration) {
        _setAdminShiftHydrationProgress(
          isHydrating: false,
          loadedCount: shiftsById.length,
          totalCount: _adminShiftTotalCount,
        );
      }
      PerformanceLogger.endTimer(opId, metadata: {
        'error': e.toString(),
        'pages': pageCount,
        'fetched_count': fetchedCount,
        'merged_count': shiftsById.length,
      });
    }
  }

  Future<void> _loadShiftData() async {
    final opId = PerformanceLogger.newOperationId(
        'ShiftManagementScreen._loadShiftData');
    final loadGeneration = ++_shiftLoadGeneration;
    PerformanceLogger.startTimer(opId, metadata: {
      'is_admin': _isAdmin,
      'user_id': _currentUserId ?? '',
    });

    setState(() => _isLoading = true);

    try {
      if (kIsWeb) {
        await _shiftsSubscription?.cancel();
        _shiftsSubscription = null;

        if (_isAdmin) {
          _setAdminShiftHydrationProgress(
            isHydrating: false,
            loadedCount: 0,
            totalCount: null,
          );
          final initialRange = _currentWeekQueryRange();
          final shifts = await ShiftService.fetchAllShifts(
            start: initialRange.start,
            end: initialRange.end,
          ).timeout(_webShiftLoadTimeout);

          PerformanceLogger.checkpoint(opId, 'shifts_fetched', metadata: {
            'mode': 'admin_visible_week_web',
            'shift_count': shifts.length,
            'range_start': initialRange.start.toIso8601String(),
            'range_end': initialRange.end.toIso8601String(),
          });

          if (mounted && loadGeneration == _shiftLoadGeneration) {
            _applyLoadedShiftData(
              shifts,
              opId,
              source: 'admin_visible_week_web',
            );
            _setAdminShiftHydrationProgress(
              isHydrating: true,
              loadedCount: shifts.length,
              totalCount: null,
            );
          }

          _requestCurrentViewPaymentsLoad(emissionOpId: opId);
          PerformanceLogger.endTimer(opId, metadata: {
            'shift_count': shifts.length,
            'payments': 'deferred',
            'mode': 'admin_visible_week_web',
            'full_hydration': 'background',
          });
          unawaited(_hydrateAllAdminWebShifts(loadGeneration));
          return;
        }

        final range = _webShiftQueryRange();

        final shifts = await ShiftService.fetchTeacherShifts(
          _currentUserId!,
          start: range?.start,
          end: range?.end,
        ).timeout(_webShiftLoadTimeout);

        PerformanceLogger.checkpoint(opId, 'shifts_fetched', metadata: {
          'mode': 'one_shot_web',
          'shift_count': shifts.length,
        });

        if (mounted && loadGeneration == _shiftLoadGeneration) {
          _applyLoadedShiftData(shifts, opId, source: 'one_shot_web');
        }

        _requestCurrentViewPaymentsLoad(emissionOpId: opId);
        PerformanceLogger.endTimer(opId, metadata: {
          'shift_count': shifts.length,
          'payments': 'deferred',
          'mode': 'one_shot_web',
        });
        return;
      }

      Stream<List<TeachingShift>> shiftsStream;

      if (_isAdmin) {
        // Admins see all shifts
        shiftsStream = ShiftService.getAllShifts();
        PerformanceLogger.checkpoint(opId, 'stream_selected', metadata: {
          'stream': 'getAllShifts',
        });
      } else {
        // Teachers only see their own shifts
        if (_currentUserId == null) {
          throw Exception('User ID not available');
        }
        shiftsStream = ShiftService.getTeacherShifts(_currentUserId!);
        PerformanceLogger.checkpoint(opId, 'stream_selected', metadata: {
          'stream': 'getTeacherShifts',
          'teacher_id': _currentUserId!,
        });
      }

      var initialEmissionHandled = false;

      await _shiftsSubscription?.cancel();
      _shiftsSubscription = shiftsStream.listen((shifts) {
        final emissionOpId = initialEmissionHandled
            ? PerformanceLogger.newOperationId(
                'ShiftManagementScreen._loadShiftData.streamEmission')
            : opId;
        if (initialEmissionHandled) {
          PerformanceLogger.startTimer(emissionOpId, metadata: {
            'is_admin': _isAdmin,
            'shift_count': shifts.length,
          });
        }

        try {
          if (!mounted) {
            if (!initialEmissionHandled) {
              initialEmissionHandled = true;
            }
            PerformanceLogger.endTimer(emissionOpId, metadata: {
              'shift_count': shifts.length,
              'reason': 'unmounted',
            });
            return;
          }

          // OPTIMIZATION: Batch load all payments in a single query instead of N queries
          // This reduces loading time from O(n) sequential queries to O(1) batch query
          PerformanceLogger.checkpoint(emissionOpId, 'shifts_received',
              metadata: {
                'shift_count': shifts.length,
              });

          if (mounted) {
            final stateStopwatch = Stopwatch()..start();
            setState(() {
              _allShifts = shifts;
              _categorizeShifts();
              _shiftStats = _buildShiftStatsFromLoadedShifts();
              _isLoading = false;
            });
            stateStopwatch.stop();
            PerformanceLogger.checkpoint(emissionOpId, 'state_updated',
                metadata: {
                  'set_state_time_ms': stateStopwatch.elapsedMilliseconds,
                  'all_shifts': _allShifts.length,
                });

            // Reload statistics when native/mobile live streams change.
            _loadShiftStatistics();
          }

          _requestCurrentViewPaymentsLoad(emissionOpId: emissionOpId);

          final metadata = {
            'shift_count': shifts.length,
            'payments': 'deferred',
          };

          if (!initialEmissionHandled) {
            initialEmissionHandled = true;
          }
          PerformanceLogger.endTimer(emissionOpId, metadata: metadata);
        } catch (e) {
          AppLogger.error('Error processing shift stream emission: $e');
          if (!initialEmissionHandled) {
            initialEmissionHandled = true;
          }
          PerformanceLogger.endTimer(emissionOpId, metadata: {
            'error': e.toString(),
            'shift_count': shifts.length,
          });
        }
      }, onError: (Object e) {
        AppLogger.error('Error in shift stream: $e');
        WebAppStabilityService.instance.noteFirestoreError(e);
        if (mounted) {
          setState(() => _isLoading = false);
        }
        if (!initialEmissionHandled) {
          initialEmissionHandled = true;
        }
        PerformanceLogger.endTimer(opId, metadata: {
          'error': e.toString(),
          'source': 'stream',
        });
      });
    } catch (e) {
      AppLogger.error('Error loading shift data: $e');
      WebAppStabilityService.instance.noteFirestoreError(e);
      PerformanceLogger.endTimer(opId, metadata: {
        'error': e.toString(),
      });
      if (mounted) {
        setState(() {
          _isLoading = false;
          _isHydratingAllWebShifts = false;
        });
      }
    }
  }

  Future<void> _loadShiftStatistics() async {
    if (kIsWeb) {
      if (mounted) {
        setState(() {
          _shiftStats = _buildShiftStatsFromLoadedShifts();
        });
      }
      return;
    }

    final opId = PerformanceLogger.newOperationId(
        'ShiftManagementScreen._loadShiftStatistics');
    PerformanceLogger.startTimer(opId, metadata: {
      'is_admin': _isAdmin,
      'user_id': _currentUserId ?? '',
    });

    try {
      Map<String, dynamic> stats;

      if (_isAdmin) {
        // Admins see all shift statistics
        PerformanceLogger.checkpoint(opId, 'stats_query_start',
            metadata: {'type': 'all'});
        stats = await ShiftService.getShiftStatistics();
      } else {
        // Teachers only see their own shift statistics
        if (_currentUserId == null) {
          throw Exception('User ID not available');
        }
        PerformanceLogger.checkpoint(opId, 'stats_query_start', metadata: {
          'type': 'teacher',
          'teacher_id': _currentUserId!,
        });
        stats = await ShiftService.getTeacherShiftStatistics(_currentUserId!);
      }

      PerformanceLogger.checkpoint(opId, 'stats_loaded', metadata: {
        'keys': stats.length,
      });

      if (mounted) {
        final stateStopwatch = Stopwatch()..start();
        setState(() {
          _shiftStats = stats;
        });
        stateStopwatch.stop();
        PerformanceLogger.checkpoint(opId, 'state_updated', metadata: {
          'set_state_time_ms': stateStopwatch.elapsedMilliseconds,
        });
      }
      PerformanceLogger.endTimer(opId, metadata: {'keys': stats.length});
    } catch (e) {
      AppLogger.error('Error loading shift statistics: $e');
      PerformanceLogger.endTimer(opId, metadata: {'error': e.toString()});
    }
  }

  Future<void> _loadTeachers() async {
    AppLogger.debug('ShiftManagement: Loading teachers using ShiftService...');
    try {
      // Use the same method as CreateShiftDialog
      final teachers = await ShiftService.getAvailableTeachers();
      AppLogger.debug(
          'ShiftManagement: ShiftService returned ${teachers.length} teachers');

      final emailToIdMap = <String, String>{
        for (final teacher in teachers)
          if (teacher.email.trim().isNotEmpty &&
              teacher.documentId.trim().isNotEmpty)
            teacher.email: teacher.documentId,
      };

      if (mounted) {
        setState(() {
          _availableTeachers = teachers;
          _teacherEmailToIdMap = emailToIdMap;
        });
        AppLogger.info(
            'ShiftManagement: ✅ Successfully loaded ${teachers.length} teachers');
      }
    } catch (e) {
      AppLogger.error('ShiftManagement: ❌ Error loading teachers: $e');
    }
  }

  Future<void> _loadLeaders() async {
    AppLogger.debug('ShiftManagement: Loading leaders using ShiftService...');
    try {
      final leaders = await ShiftService.getAvailableLeaders();
      AppLogger.debug(
          'ShiftManagement: ShiftService returned ${leaders.length} leaders');

      if (mounted) {
        setState(() {
          _availableLeaders = leaders;
        });
      }
    } catch (e) {
      AppLogger.error('ShiftManagement: ❌ Error loading leaders: $e');
    }
  }

  Future<void> _loadStudents() async {
    try {
      final students = await ShiftService.getAvailableStudents();
      if (mounted) {
        setState(() {
          _availableStudents = students;
        });
      }
    } catch (e) {
      AppLogger.error('ShiftManagement: ❌ Error loading students: $e');
    }
  }

  Future<void> _loadSubjects() async {
    try {
      final subjects = await SubjectService.getActiveSubjects();
      if (mounted) {
        setState(() {
          _availableSubjects = subjects;
        });
      }
    } catch (e) {
      AppLogger.error('ShiftManagement: ❌ Error loading subjects: $e');
    }
  }

  void _categorizeShifts() {
    final opId = PerformanceLogger.newOperationId(
        'ShiftManagementScreen._categorizeShifts');
    PerformanceLogger.startTimer(opId,
        metadata: {'total_shifts': _allShifts.length});

    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final tomorrow = today.add(const Duration(days: 1));

    final todayStopwatch = Stopwatch()..start();
    _todayShifts = _allShifts
        .where((shift) =>
            shift.shiftStart.isAfter(today) &&
            shift.shiftStart.isBefore(tomorrow))
        .toList();
    todayStopwatch.stop();
    PerformanceLogger.checkpoint(opId, 'today_filtered', metadata: {
      'today_count': _todayShifts.length,
      'time_ms': todayStopwatch.elapsedMilliseconds,
    });

    final upcomingStopwatch = Stopwatch()..start();
    _upcomingShifts = _allShifts
        .where((shift) =>
            shift.shiftStart.isAfter(now) &&
            shift.status == ShiftStatus.scheduled)
        .toList();
    upcomingStopwatch.stop();
    PerformanceLogger.checkpoint(opId, 'upcoming_filtered', metadata: {
      'upcoming_count': _upcomingShifts.length,
      'time_ms': upcomingStopwatch.elapsedMilliseconds,
    });

    final activeStopwatch = Stopwatch()..start();
    _activeShifts = _allShifts
        .where((shift) => shift.status == ShiftStatus.active)
        .toList();
    activeStopwatch.stop();
    PerformanceLogger.checkpoint(opId, 'active_filtered', metadata: {
      'active_count': _activeShifts.length,
      'time_ms': activeStopwatch.elapsedMilliseconds,
    });

    // Apply search filter
    final filterStopwatch = Stopwatch()..start();
    _filterShifts();
    filterStopwatch.stop();
    PerformanceLogger.checkpoint(opId, 'filter_applied', metadata: {
      'time_ms': filterStopwatch.elapsedMilliseconds,
    });

    PerformanceLogger.endTimer(opId, metadata: {
      'total_shifts': _allShifts.length,
      'today': _todayShifts.length,
      'upcoming': _upcomingShifts.length,
      'active': _activeShifts.length,
    });
  }

  String _getSelectedTeacherName() {
    if (_selectedTeacherFilter == null) return '';
    try {
      final teacher = _availableTeachers.firstWhere(
        (t) => t.documentId == _selectedTeacherFilter,
      );
      return '${teacher.firstName} ${teacher.lastName}';
    } catch (_) {
      try {
        final leader = _availableLeaders.firstWhere(
          (l) => l.documentId == _selectedTeacherFilter,
        );
        return '${leader.firstName} ${leader.lastName}';
      } catch (_) {
        return _selectedTeacherFilter!;
      }
    }
  }

  int _activeFilterCount() {
    int count = 0;
    if (_selectedTeacherFilter != null && _selectedTeacherFilter!.isNotEmpty) {
      count++;
    }
    if (_selectedStudentFilter != null && _selectedStudentFilter!.isNotEmpty) {
      count++;
    }
    if (_selectedSubjectFilter != null && _selectedSubjectFilter!.isNotEmpty) {
      count++;
    }
    if (_dateRangeFilter != null) count++;
    if (_timeRangeStart != null && _timeRangeEnd != null) count++;
    if (_statusFilter != null) count++;
    return count;
  }

  bool _matchesSearch(
    TeachingShift shift,
    String query,
    Set<String> matchingPersonIds,
  ) {
    if (matchingPersonIds.contains(shift.teacherId) ||
        shift.studentIds.any(matchingPersonIds.contains)) {
      return true;
    }

    return AppSearch.matches(
      query: query,
      names: [shift.teacherName, ...shift.studentNames],
      ids: [shift.id, shift.teacherId, ...shift.studentIds],
      additionalValues: [
        shift.effectiveSubjectDisplayName,
        shift.displayName,
      ],
    );
  }

  bool _matchesEmployeeSearch(Employee employee, String query) {
    return AppSearch.matches(
      query: query,
      names: [
        '${employee.firstName} ${employee.lastName}',
        '${employee.lastName} ${employee.firstName}',
      ],
      emails: [employee.email],
      phones: [
        employee.mobilePhone,
        '${employee.countryCode}${employee.mobilePhone}',
      ],
      ids: [
        employee.documentId,
        employee.studentCode,
        employee.kioskCode,
      ],
    );
  }

  bool _isShiftStartInTimeRange(
    TeachingShift shift,
    TimeOfDay start,
    TimeOfDay end,
  ) {
    final startMinutes = start.hour * 60 + start.minute;
    final endMinutes = end.hour * 60 + end.minute;
    final wrapsMidnight = endMinutes <= startMinutes;

    final localStart =
        TimezoneUtils.convertToTimezone(shift.shiftStart, shift.adminTimezone);
    final minutes = localStart.hour * 60 + localStart.minute;

    if (!wrapsMidnight) {
      return minutes >= startMinutes && minutes <= endMinutes;
    }
    return minutes >= startMinutes || minutes <= endMinutes;
  }

  List<TeachingShift> _applySearchAndFilters(List<TeachingShift> shifts) {
    final query = _searchQuery.trim().toLowerCase();
    final matchingPersonIds = query.isEmpty
        ? const <String>{}
        : [
            ..._availableTeachers,
            ..._availableLeaders,
            ..._availableStudents,
          ]
            .where((employee) => _matchesEmployeeSearch(employee, query))
            .map((employee) => employee.documentId)
            .toSet();

    String? selectedSubjectName;
    if (_selectedSubjectFilter != null && _selectedSubjectFilter!.isNotEmpty) {
      for (final subject in _availableSubjects) {
        if (subject.id == _selectedSubjectFilter) {
          selectedSubjectName = subject.name;
          break;
        }
      }
    }

    DateTime? rangeStart;
    DateTime? rangeEnd;
    if (_dateRangeFilter != null) {
      rangeStart = DateTime(
        _dateRangeFilter!.start.year,
        _dateRangeFilter!.start.month,
        _dateRangeFilter!.start.day,
      );
      rangeEnd = DateTime(
        _dateRangeFilter!.end.year,
        _dateRangeFilter!.end.month,
        _dateRangeFilter!.end.day,
        23,
        59,
        59,
        999,
      );
    }

    return shifts.where((shift) {
      if (query.isNotEmpty &&
          !_matchesSearch(shift, query, matchingPersonIds)) {
        return false;
      }

      if (_selectedTeacherFilter != null &&
          _selectedTeacherFilter!.isNotEmpty) {
        if (shift.teacherId != _selectedTeacherFilter) return false;
      }

      if (_selectedStudentFilter != null &&
          _selectedStudentFilter!.isNotEmpty) {
        if (!shift.studentIds.contains(_selectedStudentFilter)) return false;
      }

      if (_selectedSubjectFilter != null &&
          _selectedSubjectFilter!.isNotEmpty) {
        final matchesSubjectId = shift.subjectId == _selectedSubjectFilter;
        final matchesLegacySubject = selectedSubjectName != null &&
            shift.subject.name == selectedSubjectName;
        if (!matchesSubjectId && !matchesLegacySubject) return false;
      }

      if (_statusFilter != null && shift.status != _statusFilter) return false;

      if (rangeStart != null && rangeEnd != null) {
        if (shift.shiftStart.isBefore(rangeStart) ||
            shift.shiftStart.isAfter(rangeEnd)) {
          return false;
        }
      }

      if (_timeRangeStart != null && _timeRangeEnd != null) {
        if (!_isShiftStartInTimeRange(
            shift, _timeRangeStart!, _timeRangeEnd!)) {
          return false;
        }
      }

      return true;
    }).toList();
  }

  void _filterShifts() {
    _filteredAllShifts = _applySearchAndFilters(_allShifts);
    _filteredTodayShifts = _applySearchAndFilters(_todayShifts);
    _filteredUpcomingShifts = _applySearchAndFilters(_upcomingShifts);
    _filteredActiveShifts = _applySearchAndFilters(_activeShifts);
  }

  int _getFilteredShiftsCount() {
    return _filteredAllShifts.length;
  }

  @override
  Widget build(BuildContext context) {
    if (!_isLoading && !_isAdmin) {
      return Scaffold(
        backgroundColor: Color(0xffF8FAFC),
        body: Center(
          child: Text(
            AppLocalizations.of(context)!.accessRestricted,
            style: TextStyle(
              fontSize: 16,
              color: Color(0xff6B7280),
              fontWeight: FontWeight.w600,
            ),
          ),
        ),
      );
    }

    return Scaffold(
      backgroundColor: const Color(0xffF8FAFC),
      body: ScrollNotificationObserver(
        child: SelectionArea(
          child: LayoutBuilder(
            builder: (context, constraints) {
              final viewportHeight = constraints.maxHeight;
              return Scrollbar(
                controller: _pageScrollController,
                thumbVisibility: true,
                interactive: true,
                child: SingleChildScrollView(
                  controller: _pageScrollController,
                  padding: EdgeInsets.zero,
                  child: ConstrainedBox(
                    constraints: BoxConstraints(minHeight: viewportHeight),
                    child: Column(
                      children: [
                        _buildHeader(),
                        _buildStatsCards(),
                        _buildTabContentScrollable(context, viewportHeight),
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }

  // Scroll-friendly tab content: avoids Expanded and gives TabBarView a bounded height
  Widget _buildTabContentScrollable(
      BuildContext context, double viewportHeight) {
    // More height for the tab content - reduced header/stats space
    final tabViewHeight = math.max(450.0, viewportHeight * 0.75);

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffE2E8F0)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withOpacity(0.04),
            blurRadius: 4,
            offset: const Offset(0, 1),
          ),
        ],
      ),
      child: Column(
        children: [
          // View toggle + Tabs - compact
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
            child: Row(
              children: [
                // Tabs on the left
                Expanded(
                  child: TabBar(
                    controller: _tabController,
                    labelColor: const Color(0xff0386FF),
                    unselectedLabelColor: const Color(0xff6B7280),
                    indicatorColor: const Color(0xff0386FF),
                    isScrollable: true,
                    tabAlignment: TabAlignment.start,
                    labelPadding: const EdgeInsets.symmetric(horizontal: 12),
                    labelStyle: GoogleFonts.inter(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                    unselectedLabelStyle: GoogleFonts.inter(
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                    ),
                    tabs: [
                      Tab(
                          text: AppLocalizations.of(context)!
                              .shiftTabAllCount(_filteredAllShifts.length)),
                      Tab(
                          text: AppLocalizations.of(context)!
                              .shiftTabTodayCount(_filteredTodayShifts.length)),
                      Tab(
                          text: AppLocalizations.of(context)!
                              .shiftTabUpcomingCount(
                                  _filteredUpcomingShifts.length)),
                      Tab(
                          text: AppLocalizations.of(context)!
                              .shiftTabActiveCount(
                                  _filteredActiveShifts.length)),
                    ],
                  ),
                ),
                // Toggle on the right
                _buildAdminViewToggle(),
              ],
            ),
          ),
          const Divider(height: 1),
          // Search Bar + Filters
          if (_viewMode == 'grid' || _viewMode == 'week' || _viewMode == 'list')
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: const BoxDecoration(
                border: Border(
                  bottom: BorderSide(color: Color(0xffE2E8F0), width: 1),
                ),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _searchController,
                      style: GoogleFonts.inter(
                        fontSize: 14,
                        color: const Color(0xff374151),
                      ),
                      decoration: InputDecoration(
                        hintText:
                            AppLocalizations.of(context)!.searchUsersOrShifts,
                        hintStyle: GoogleFonts.inter(
                          fontSize: 14,
                          color: const Color(0xff9CA3AF),
                        ),
                        prefixIcon: const Icon(Icons.search,
                            size: 20, color: Color(0xff6B7280)),
                        suffixIcon: _searchQuery.isNotEmpty
                            ? IconButton(
                                icon: const Icon(Icons.clear,
                                    size: 20, color: Color(0xff6B7280)),
                                onPressed: () {
                                  _searchController.clear();
                                  setState(() {
                                    _searchQuery = '';
                                    _filterShifts();
                                  });
                                },
                              )
                            : null,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                          borderSide:
                              const BorderSide(color: Color(0xffE2E8F0)),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                          borderSide:
                              const BorderSide(color: Color(0xffE2E8F0)),
                        ),
                        focusedBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(8),
                          borderSide: const BorderSide(
                              color: Color(0xff0386FF), width: 2),
                        ),
                        contentPadding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 10),
                        isDense: true,
                      ),
                      onChanged: (value) {
                        setState(() {
                          _searchQuery = value;
                          _filterShifts();
                        });
                      },
                    ),
                  ),
                  // Active teacher filter chip - shows when teacher is selected
                  if (_selectedTeacherFilter != null &&
                      _selectedTeacherFilter!.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    Chip(
                      label: Text(
                        _getSelectedTeacherName(),
                        style: GoogleFonts.inter(
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                            color: const Color(0xFF0386FF)),
                      ),
                      avatar: const Icon(Icons.person,
                          size: 16, color: Color(0xFF0386FF)),
                      backgroundColor: const Color(0xFF0386FF).withOpacity(0.1),
                      deleteIcon: const Icon(Icons.close, size: 14),
                      deleteIconColor: const Color(0xFF0386FF),
                      onDeleted: () {
                        setState(() {
                          _selectedTeacherFilter = null;
                          _filterShifts();
                        });
                      },
                      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                      visualDensity: VisualDensity.compact,
                    ),
                  ],
                  if (_searchQuery.isNotEmpty || _activeFilterCount() > 0) ...[
                    const SizedBox(width: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 6),
                      decoration: BoxDecoration(
                        color: const Color(0xFF0386FF).withOpacity(0.1),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Text(
                        '${_getFilteredShiftsCount()} results',
                        style: GoogleFonts.inter(
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                          color: const Color(0xFF0386FF),
                        ),
                      ),
                    ),
                  ],
                  const SizedBox(width: 8),
                  Stack(
                    children: [
                      IconButton(
                        tooltip: _filtersExpanded
                            ? AppLocalizations.of(context)!.hideFilters
                            : AppLocalizations.of(context)!.showFilters,
                        onPressed: () {
                          setState(() {
                            _filtersExpanded = !_filtersExpanded;
                          });
                        },
                        icon: Icon(
                          Icons.filter_list,
                          size: 20,
                          color: _activeFilterCount() > 0
                              ? const Color(0xff0386FF)
                              : const Color(0xff6B7280),
                        ),
                      ),
                      if (_activeFilterCount() > 0)
                        Positioned(
                          right: 8,
                          top: 8,
                          child: Container(
                            width: 8,
                            height: 8,
                            decoration: const BoxDecoration(
                              color: Color(0xff0386FF),
                              shape: BoxShape.circle,
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),
          if (_filtersExpanded)
            ShiftFilterPanel(
              teachers: _availableTeachers,
              students: _availableStudents,
              subjects: _availableSubjects,
              selectedTeacherId: _selectedTeacherFilter,
              selectedStudentId: _selectedStudentFilter,
              selectedSubjectId: _selectedSubjectFilter,
              dateRange: _dateRangeFilter,
              timeRangeStart: _timeRangeStart,
              timeRangeEnd: _timeRangeEnd,
              statusFilter: _statusFilter,
              onClear: () {
                setState(() {
                  _selectedTeacherFilter = null;
                  _selectedStudentFilter = null;
                  _selectedSubjectFilter = null;
                  _dateRangeFilter = null;
                  _timeRangeStart = null;
                  _timeRangeEnd = null;
                  _statusFilter = null;
                  _filterShifts();
                });
              },
              onApply: ({
                String? teacherId,
                String? studentId,
                String? subjectId,
                DateTimeRange? dateRange,
                TimeOfDay? timeStart,
                TimeOfDay? timeEnd,
                ShiftStatus? status,
              }) {
                setState(() {
                  _selectedTeacherFilter = teacherId;
                  _selectedStudentFilter = studentId;
                  _selectedSubjectFilter = subjectId;
                  _dateRangeFilter = dateRange;
                  _timeRangeStart = timeStart;
                  _timeRangeEnd = timeEnd;
                  _statusFilter = status;
                  _filterShifts();
                });
              },
            ),
          // Week navigation bar (Grid view) - always visible so users can go to any week
          if (_viewMode == 'grid') _buildWeekNavigationBar(),
          // Tab contents - fixed, scrollable region
          SizedBox(
            height: tabViewHeight,
            child: AnimatedBuilder(
              animation: _tabController,
              builder: (context, child) =>
                  _buildShiftView(_currentFilteredShiftsForPayments()),
            ),
          ),
        ],
      ),
    );
  }

  /// Week navigation bar shown in Grid view so users can move to any week
  Widget _buildWeekNavigationBar() {
    final l10n = AppLocalizations.of(context)!;
    final weekEnd = _currentWeekStart.add(const Duration(days: 6));
    final rangeStart = DateFormat('EEE M/d').format(_currentWeekStart);
    final rangeEnd = DateFormat('EEE M/d').format(weekEnd);
    final now = DateTime.now();
    final todayWeekStart = now.subtract(Duration(days: now.weekday - 1));
    final isCurrentWeek = _currentWeekStart.year == todayWeekStart.year &&
        _currentWeekStart.month == todayWeekStart.month &&
        _currentWeekStart.day == todayWeekStart.day;

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: const BoxDecoration(
        color: Color(0xffF8FAFC),
        border: Border(
          bottom: BorderSide(color: Color(0xffE2E8F0), width: 1),
        ),
      ),
      child: Row(
        children: [
          Icon(Icons.calendar_view_week,
              size: 18, color: const Color(0xff0386FF)),
          const SizedBox(width: 8),
          Text(
            l10n.previousWeek,
            style: GoogleFonts.inter(
              fontSize: 13,
              fontWeight: FontWeight.w500,
              color: const Color(0xff0386FF),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.chevron_left, size: 22),
            color: const Color(0xff0386FF),
            padding: const EdgeInsets.all(4),
            constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
            tooltip: l10n.previousWeek,
            onPressed: () {
              setState(() {
                _currentWeekStart =
                    _currentWeekStart.subtract(const Duration(days: 7));
              });
            },
          ),
          Expanded(
            child: Text(
              '$rangeStart → $rangeEnd',
              style: GoogleFonts.inter(
                fontSize: 13,
                fontWeight: FontWeight.w600,
                color: const Color(0xff374151),
              ),
              textAlign: TextAlign.center,
            ),
          ),
          IconButton(
            icon: const Icon(Icons.chevron_right, size: 22),
            color: const Color(0xff0386FF),
            padding: const EdgeInsets.all(4),
            constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
            tooltip: l10n.nextWeek,
            onPressed: () {
              setState(() {
                _currentWeekStart =
                    _currentWeekStart.add(const Duration(days: 7));
              });
            },
          ),
          Text(
            l10n.nextWeek,
            style: GoogleFonts.inter(
              fontSize: 13,
              fontWeight: FontWeight.w500,
              color: const Color(0xff0386FF),
            ),
          ),
          if (!isCurrentWeek) ...[
            const SizedBox(width: 12),
            TextButton.icon(
              onPressed: () {
                setState(() {
                  _currentWeekStart = DateTime(now.year, now.month, now.day)
                      .subtract(Duration(days: now.weekday - 1));
                });
              },
              icon: const Icon(Icons.today, size: 16, color: Color(0xff0386FF)),
              label: Text(
                AppLocalizations.of(context)!.shiftThisWeek,
                style: GoogleFonts.inter(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff0386FF),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildAdminViewToggle() {
    return Container(
      decoration: BoxDecoration(
        color: const Color(0xffF3F4F6),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          _buildToggleButton(
            icon: Icons.grid_on,
            label: AppLocalizations.of(context)!.shiftManagementGrid,
            selected: _viewMode == 'grid',
            onTap: () {
              setState(() {
                _viewMode = 'grid';
                _isCalendarView = false;
              });
              _queueCurrentViewPaymentRefresh('grid_view_selected');
            },
          ),
          _buildToggleButton(
            icon: Icons.view_list,
            label: AppLocalizations.of(context)!.shiftManagementList,
            selected: _viewMode == 'list',
            onTap: () {
              setState(() {
                _viewMode = 'list';
                _isCalendarView = false;
              });
              _queueCurrentViewPaymentRefresh('list_view_selected');
            },
          ),
        ],
      ),
    );
  }

  Widget _buildToggleButton({
    required IconData icon,
    required String label,
    required bool selected,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(
          color: selected ? const Color(0xff0386FF) : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          children: [
            Icon(icon,
                size: 16,
                color: selected ? Colors.white : const Color(0xff6B7280)),
            const SizedBox(width: 6),
            Text(
              label,
              style: GoogleFonts.inter(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: selected ? Colors.white : const Color(0xff6B7280),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildShiftCalendar(List<TeachingShift> shifts) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12.0),
      child: TeacherShiftCalendar(
        shifts: shifts,
        onSelectShift: _showShiftDetails,
        initialView: CalendarView.week,
      ),
    );
  }

  /// Opens the pause requests and, if a decision changed a class, reads the
  /// shifts again on the way back.
  Future<void> _openPauseRequests() async {
    var changed = false;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (context) =>
            PauseRequestsScreen(onChanged: () => changed = true),
      ),
    );
    if (changed && mounted) _loadShiftData();
  }

  Widget _buildCompactHeader() {
    return CompactShiftHeader(
      currentWeekStart: _currentWeekStart,
      onWeekChanged: (newWeekStart) {
        setState(() {
          _currentWeekStart = newWeekStart;
        });
      },
      onViewOptionSelected: (value) {
        var shouldRefreshPayments = false;
        setState(() {
          if (value == 'grid' || value == 'week' || value == 'list') {
            _viewMode = value;
            _isCalendarView = value == 'week';
            shouldRefreshPayments = true;
          } else if (value == 'teachers' ||
              value == 'leaders' ||
              value == 'all') {
            _scheduleTypeFilter = value;
          }
        });
        if (shouldRefreshPayments) {
          _queueCurrentViewPaymentRefresh('compact_view_selected');
        }
      },
      onActionSelected: (value) async {
        if (value == 'subjects') {
          showDialog(
            context: context,
            builder: (context) => const SubjectManagementDialog(),
          ).then((_) => _loadShiftData());
        } else if (value == 'pay') {
          showDialog(
            context: context,
            builder: (context) => const PaySettingsDialog(),
          );
        } else if (value == 'dst') {
          _showDSTAdjustmentDialog();
        } else if (value == 'select') {
          _toggleSelectionMode();
        } else if (value == 'delete_teacher') {
          _showTeacherSearchDialog();
        } else if (value == 'duplicate_week') {
          _showDuplicateWeekDialog();
        } else if (value == 'recording_access') {
          _showBulkRecordingPermissionDialog();
        } else if (value == 'reschedule_requests') {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (context) => const RescheduleRequestsScreen(),
            ),
          );
        } else if (value == 'pause_requests') {
          _openPauseRequests();
        }
      },
      onAddSelected: (value) {
        if (value == 'teacher_shift') {
          _showCreateShiftDialog(category: ShiftCategory.teaching);
        } else if (value == 'leader_shift') {
          _showCreateShiftDialog(category: ShiftCategory.leadership);
        }
      },
      onRefresh: () {
        _loadShiftData();
        if (!kIsWeb) {
          _loadShiftStatistics();
        }
      },
      isAdmin: _isAdmin,
    );
  }

  Widget _buildHeader() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(
          bottom: BorderSide(color: Color(0xffE2E8F0), width: 1),
        ),
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: const Color(0xff0386FF).withOpacity(0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(
              Icons.schedule,
              color: Color(0xff0386FF),
              size: 22,
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            _isAdmin
                                ? AppLocalizations.of(context)!
                                    .shiftManagementTitle
                                : AppLocalizations.of(context)!.sidebarMyshifts,
                            style: GoogleFonts.inter(
                              fontSize: 20,
                              fontWeight: FontWeight.w700,
                              color: const Color(0xff111827),
                            ),
                          ),
                        ],
                      ),
                    ),
                    // Action buttons
                    if (!_isLoading) ...[
                      // Only show admin controls for admins
                      if (_isAdmin) ...[
                        ElevatedButton.icon(
                          onPressed: _showCreateShiftDialog,
                          icon: const Icon(Icons.add, size: 20),
                          label: Text(
                            AppLocalizations.of(context)!.createShift,
                            style:
                                GoogleFonts.inter(fontWeight: FontWeight.w600),
                          ),
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xff0386FF),
                            foregroundColor: Colors.white,
                            padding: const EdgeInsets.symmetric(
                                horizontal: 16, vertical: 12),
                          ),
                        ),
                        const SizedBox(width: 12),
                        PopupMenuButton<String>(
                          onSelected: (value) async {
                            if (value == 'manage_subjects') {
                              showDialog(
                                context: context,
                                builder: (context) =>
                                    const SubjectManagementDialog(),
                              ).then((_) => _loadShiftData());
                            } else if (value == 'manage_templates') {
                              showDialog(
                                context: context,
                                builder: (context) => TemplateManagementDialog(
                                  onTemplateUpdated: () {
                                    _loadShiftData();
                                    if (!kIsWeb) {
                                      _loadShiftStatistics();
                                    }
                                  },
                                ),
                              );
                            } else if (value == 'pay_settings') {
                              showDialog(
                                context: context,
                                builder: (context) => const PaySettingsDialog(),
                              );
                            } else if (value == 'dst_adjustment') {
                              _showDSTAdjustmentDialog();
                            } else if (value == 'recording_access') {
                              _showBulkRecordingPermissionDialog();
                            } else if (value == 'reschedule_requests') {
                              Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (context) =>
                                      const RescheduleRequestsScreen(),
                                ),
                              );
                            } else if (value == 'pause_requests') {
                              _openPauseRequests();
                            }
                          },
                          itemBuilder: (context) => [
                            PopupMenuItem(
                              value: 'reschedule_requests',
                              child: Row(
                                children: [
                                  Icon(Icons.event_repeat,
                                      size: 20, color: Color(0xff0386FF)),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .rescheduleRequestsTitle),
                                ],
                              ),
                            ),
                            PopupMenuItem(
                              value: 'pause_requests',
                              child: Row(
                                children: [
                                  Icon(Icons.pause_circle_outline,
                                      size: 20, color: Color(0xffB45309)),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .pauseRequestsTitle),
                                ],
                              ),
                            ),
                            PopupMenuItem(
                              value: 'manage_subjects',
                              child: Row(
                                children: [
                                  Icon(Icons.subject,
                                      size: 20, color: Color(0xff0386FF)),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .manageSubjects),
                                ],
                              ),
                            ),
                            PopupMenuItem(
                              value: 'manage_templates',
                              child: Row(
                                children: [
                                  Icon(Icons.event_repeat,
                                      size: 20, color: Color(0xff8B5CF6)),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .shiftTemplateManagement),
                                ],
                              ),
                            ),
                            PopupMenuItem(
                              value: 'pay_settings',
                              child: Row(
                                children: [
                                  Icon(Icons.attach_money,
                                      size: 20, color: Colors.green),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .paySettings),
                                ],
                              ),
                            ),
                            PopupMenuItem(
                              value: 'dst_adjustment',
                              child: Row(
                                children: [
                                  Icon(Icons.access_time,
                                      size: 20, color: Colors.orange),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .dstTimeAdjustment),
                                ],
                              ),
                            ),
                            PopupMenuItem(
                              value: 'recording_access',
                              child: Row(
                                children: [
                                  Icon(Icons.video_library_outlined,
                                      size: 20, color: Color(0xff0E72ED)),
                                  SizedBox(width: 8),
                                  Text(AppLocalizations.of(context)!
                                      .bulkClassRecordingMenu),
                                ],
                              ),
                            ),
                          ],
                          child: Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(
                              border:
                                  Border.all(color: const Color(0xffE2E8F0)),
                              borderRadius: BorderRadius.circular(8),
                              color: Colors.white,
                            ),
                            child: const Icon(
                              Icons.settings,
                              size: 20,
                              color: Color(0xff6B7280),
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        TextButton.icon(
                          onPressed: _toggleSelectionMode,
                          icon: Icon(
                            _isSelectionMode ? Icons.close : Icons.checklist,
                            size: 20,
                          ),
                          label: Text(
                            _isSelectionMode
                                ? AppLocalizations.of(context)!.commonCancel
                                : AppLocalizations.of(context)!.select,
                            style:
                                GoogleFonts.inter(fontWeight: FontWeight.w600),
                          ),
                          style: TextButton.styleFrom(
                            foregroundColor: _isSelectionMode
                                ? Colors.red
                                : const Color(0xff0386FF),
                          ),
                        ),
                        if (_isSelectionMode) ...[
                          if (_selectedShiftIds.isNotEmpty) ...[
                            const SizedBox(width: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 12, vertical: 6),
                              decoration: BoxDecoration(
                                color: const Color(0xFF0386FF).withOpacity(0.1),
                                borderRadius: BorderRadius.circular(16),
                              ),
                              child: Text(
                                '${_selectedShiftIds.length} selected',
                                style: GoogleFonts.inter(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                  color: const Color(0xFF0386FF),
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            ElevatedButton.icon(
                              onPressed: _editSelectedShifts,
                              icon: const Icon(Icons.edit, size: 20),
                              label: Text(
                                'Edit (${_selectedShiftIds.length})',
                                style: GoogleFonts.inter(
                                    fontWeight: FontWeight.w600),
                              ),
                              style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xff0386FF),
                                foregroundColor: Colors.white,
                              ),
                            ),
                            const SizedBox(width: 8),
                            ElevatedButton.icon(
                              onPressed: _deleteSelectedShifts,
                              icon: const Icon(Icons.delete, size: 20),
                              label: Text(
                                'Delete (${_selectedShiftIds.length})',
                                style: GoogleFonts.inter(
                                    fontWeight: FontWeight.w600),
                              ),
                              style: ElevatedButton.styleFrom(
                                backgroundColor: Colors.red,
                                foregroundColor: Colors.white,
                              ),
                            ),
                          ],
                        ],
                        if (!_isSelectionMode) ...[
                          const SizedBox(width: 12),
                          // Teacher selection searchable dropdown
                          Container(
                            width: 200,
                            height: 44,
                            decoration: BoxDecoration(
                              border:
                                  Border.all(color: const Color(0xffE2E8F0)),
                              borderRadius: BorderRadius.circular(8),
                              color: Colors.white,
                            ),
                            child: Material(
                              color: Colors.transparent,
                              child: InkWell(
                                onTap: _availableTeachers.isNotEmpty
                                    ? _showTeacherSearchDialog
                                    : null,
                                borderRadius: BorderRadius.circular(8),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 12),
                                  child: Row(
                                    children: [
                                      Expanded(
                                        child: Text(
                                          _selectedTeacherForDeletion != null
                                              ? _getTeacherDisplayName(
                                                  _selectedTeacherForDeletion!)
                                              : _availableTeachers.isEmpty
                                                  ? 'Loading teachers...'
                                                  : 'Search Teacher (${_availableTeachers.length})',
                                          style: GoogleFonts.inter(
                                            fontSize: 14,
                                            color:
                                                _selectedTeacherForDeletion !=
                                                        null
                                                    ? const Color(0xff111827)
                                                    : const Color(0xff6B7280),
                                          ),
                                          overflow: TextOverflow.ellipsis,
                                        ),
                                      ),
                                      Icon(
                                        _selectedTeacherForDeletion != null
                                            ? Icons.person
                                            : Icons.search,
                                        color: const Color(0xff6B7280),
                                        size: 18,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                          const SizedBox(width: 8),
                          // Delete teacher shifts button
                          ElevatedButton.icon(
                            onPressed: _selectedTeacherForDeletion != null
                                ? _deleteTeacherShifts
                                : null,
                            icon: const Icon(Icons.person_remove, size: 20),
                            label: Text(
                              AppLocalizations.of(context)!.deleteTeacherShifts,
                              style: GoogleFonts.inter(
                                  fontWeight: FontWeight.w600),
                            ),
                            style: ElevatedButton.styleFrom(
                              backgroundColor:
                                  _selectedTeacherForDeletion != null
                                      ? Colors.red
                                      : Colors.grey,
                              foregroundColor: Colors.white,
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 16, vertical: 12),
                            ),
                          ),
                        ],
                      ],
                    ],
                  ],
                ),
              ],
            ),
          ),
          if (!_isLoading)
            IconButton(
              onPressed: () {
                _loadShiftData();
                _loadShiftStatistics();
              },
              icon: const Icon(Icons.refresh),
              color: const Color(0xff6B7280),
            ),
        ],
      ),
    );
  }

  Widget _buildStatsCards() {
    if (_isLoading) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        child: Center(
          child: _buildShiftLoadingChip(isInitialLoad: true),
        ),
      );
    }

    // Compact stats row - single line
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            _buildCompactStatChip(
              AppLocalizations.of(context)!.total,
              '${_shiftStats['total_shifts'] ?? 0}',
              Icons.event,
              const Color(0xff0386FF),
            ),
            const SizedBox(width: 8),
            _buildCompactStatChip(
              AppLocalizations.of(context)!.shiftActive,
              '${_shiftStats['active_shifts'] ?? 0}',
              Icons.play_circle_fill,
              const Color(0xff10B981),
            ),
            const SizedBox(width: 8),
            _buildCompactStatChip(
              AppLocalizations.of(context)!.dashboardToday,
              '${_shiftStats['today_shifts'] ?? 0}',
              Icons.today,
              const Color(0xffF59E0B),
            ),
            const SizedBox(width: 8),
            _buildCompactStatChip(
              AppLocalizations.of(context)!.shiftUpcoming,
              '${_shiftStats['upcoming_shifts'] ?? 0}',
              Icons.upcoming,
              const Color(0xff8B5CF6),
            ),
            if (_isHydratingAllWebShifts) ...[
              const SizedBox(width: 8),
              _buildShiftLoadingChip(),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildShiftLoadingChip({bool isInitialLoad = false}) {
    final l10n = AppLocalizations.of(context)!;
    final total = _adminShiftTotalCount;
    final loaded = _hydratedAdminShiftCount;
    final progress = !isInitialLoad && total != null && total > 0
        ? (loaded / total).clamp(0.0, 1.0)
        : null;
    final percent = progress == null ? null : (progress * 100).floor();
    final cappedLoaded = total == null ? loaded : math.min(loaded, total);
    final label = isInitialLoad
        ? l10n.shiftLoadingCurrentWeek
        : percent == null
            ? l10n.shiftLoadingFullHistoryCount(loaded)
            : l10n.shiftLoadingFullHistoryPercent(
                percent,
                cappedLoaded,
                total!,
              );

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xff0386FF).withOpacity(0.08),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: const Color(0xff0386FF).withOpacity(0.24)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          SizedBox(
            width: 14,
            height: 14,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              value: progress,
              color: const Color(0xff0386FF),
              backgroundColor: progress == null
                  ? null
                  : const Color(0xff0386FF).withOpacity(0.14),
            ),
          ),
          const SizedBox(width: 8),
          Text(
            label,
            style: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w600,
              color: const Color(0xff0369C9),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCompactStatChip(
      String title, String value, IconData icon, Color color) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      decoration: BoxDecoration(
        color: color.withOpacity(0.1),
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: color.withOpacity(0.2)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, color: color, size: 16),
          const SizedBox(width: 6),
          Text(
            title,
            style: GoogleFonts.inter(
              fontSize: 12,
              color: color,
            ),
          ),
          const SizedBox(width: 4),
          Text(
            value,
            style: GoogleFonts.inter(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: color,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStatCard(
      String title, String value, IconData icon, Color color) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffE2E8F0)),
        boxShadow: [
          BoxShadow(
            color: Colors.black.withOpacity(0.04),
            blurRadius: 4,
            offset: const Offset(0, 1),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Icon(icon, color: color, size: 18),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: color.withOpacity(0.1),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  AppLocalizations.of(context)!.live,
                  style: GoogleFonts.inter(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: color,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Text(
            value,
            style: GoogleFonts.inter(
              fontSize: 32,
              fontWeight: FontWeight.w700,
              color: const Color(0xff111827),
            ),
          ),
          const SizedBox(height: 4),
          Text(
            title,
            style: GoogleFonts.inter(
              fontSize: 14,
              color: const Color(0xff6B7280),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTabContent() {
    return Expanded(
      child: Container(
        margin: const EdgeInsets.all(24),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xffE2E8F0)),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withOpacity(0.04),
              blurRadius: 8,
              offset: const Offset(0, 2),
            ),
          ],
        ),
        child: Column(
          children: [
            // Search functionality moved to grid header - removed duplicate search bar
            Container(
              padding: const EdgeInsets.all(20),
              decoration: const BoxDecoration(
                border: Border(
                  bottom: BorderSide(color: Color(0xffE2E8F0), width: 1),
                ),
              ),
              child: TabBar(
                controller: _tabController,
                labelColor: const Color(0xff0386FF),
                unselectedLabelColor: const Color(0xff6B7280),
                indicatorColor: const Color(0xff0386FF),
                labelStyle: GoogleFonts.inter(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
                unselectedLabelStyle: GoogleFonts.inter(
                  fontSize: 14,
                  fontWeight: FontWeight.w500,
                ),
                tabs: [
                  Tab(
                      text: AppLocalizations.of(context)!
                          .shiftTabAllCount(_filteredAllShifts.length)),
                  Tab(
                      text: AppLocalizations.of(context)!
                          .shiftTabTodayCount(_filteredTodayShifts.length)),
                  Tab(
                      text: AppLocalizations.of(context)!.shiftTabUpcomingCount(
                          _filteredUpcomingShifts.length)),
                  Tab(
                      text: AppLocalizations.of(context)!
                          .shiftTabActiveCount(_filteredActiveShifts.length)),
                ],
              ),
            ),
            Expanded(
              child: TabBarView(
                controller: _tabController,
                children: [
                  _buildShiftDataGrid(_filteredAllShifts),
                  _buildShiftDataGrid(_filteredTodayShifts),
                  _buildShiftDataGrid(_filteredUpcomingShifts),
                  _buildShiftDataGrid(_filteredActiveShifts),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildShiftView(List<TeachingShift> shifts) {
    // Apply schedule type filter
    final filteredShifts = _applyScheduleTypeFilter(shifts);

    // Debug output
    AppLogger.debug(
        'ShiftManagement: _buildShiftView called with viewMode=$_viewMode, isAdmin=$_isAdmin, shifts=${shifts.length}');

    // Switch between view modes
    if (_viewMode == 'grid') {
      AppLogger.debug('ShiftManagement: Rendering WeeklyScheduleGrid');
      return _buildWeeklyScheduleGrid(filteredShifts);
    } else if (_viewMode == 'week') {
      AppLogger.debug('ShiftManagement: Rendering Calendar');
      return _buildShiftCalendar(filteredShifts);
    } else {
      AppLogger.debug('ShiftManagement: Rendering selectable list view');
      return _buildSelectableShiftList(filteredShifts);
    }
  }

  List<TeachingShift> _applyScheduleTypeFilter(List<TeachingShift> shifts) {
    if (_scheduleTypeFilter == 'all') {
      return shifts;
    } else if (_scheduleTypeFilter == 'teachers') {
      return shifts.where((s) => s.category == ShiftCategory.teaching).toList();
    } else if (_scheduleTypeFilter == 'leaders') {
      return shifts.where((s) => s.category != ShiftCategory.teaching).toList();
    }
    return shifts;
  }

  Widget _buildWeeklyScheduleGrid(List<TeachingShift> shifts) {
    // Filter shifts to current week
    final weekEnd = _currentWeekStart.add(const Duration(days: 6));
    final weekShifts = shifts.where((shift) {
      final shiftDate = DateTime(
        shift.shiftStart.year,
        shift.shiftStart.month,
        shift.shiftStart.day,
      );
      return shiftDate
              .isAfter(_currentWeekStart.subtract(const Duration(days: 1))) &&
          shiftDate.isBefore(weekEnd.add(const Duration(days: 1)));
    }).toList();

    // When a teacher is selected in the filter, show only that person in the grid
    final teachersToShow =
        _selectedTeacherFilter != null && _selectedTeacherFilter!.isNotEmpty
            ? _availableTeachers
                .where((t) => t.documentId == _selectedTeacherFilter)
                .toList()
            : _availableTeachers;
    final leadersToShow =
        _selectedTeacherFilter != null && _selectedTeacherFilter!.isNotEmpty
            ? _availableLeaders
                .where((l) => l.documentId == _selectedTeacherFilter)
                .toList()
            : _availableLeaders;

    final grid = WeeklyScheduleGrid(
      weekStart: _currentWeekStart,
      shifts: weekShifts,
      teachers: teachersToShow,
      leaders: leadersToShow,
      scheduleTypeFilter: _scheduleTypeFilter,
      searchQuery: _searchQuery,
      onSearchChanged: (query) {
        setState(() {
          _searchQuery = query;
          _filterShifts();
        });
      },
      onShiftTap: _showShiftDetails,
      onEditShift: _isAdmin ? _editShift : null,
      onDeleteShift: _isAdmin ? _deleteShift : null,
      onCreateShift: (userId, date, time) {
        // Open create shift dialog with pre-filled teacher
        _showCreateShiftDialogWithPrefill(
          userId: userId,
          date: date,
          time: time,
          category: _scheduleTypeFilter == 'leaders'
              ? ShiftCategory.leadership
              : ShiftCategory.teaching,
        );
      },
      onUserTap: (email) {
        // Filter shifts by teacher - find teacher ID from email for proper filtering
        final teacherId = _teacherEmailToIdMap[email];
        setState(() {
          if (teacherId != null && teacherId.isNotEmpty) {
            _selectedTeacherFilter = teacherId;
          } else {
            // Fallback to search by email if ID not found
            _searchQuery = email;
          }
          _searchController.text = '';
          _searchQuery = '';
          _filterShifts();
        });
      },
      onWeekChanged: (newWeekStart) {
        setState(() {
          _currentWeekStart = newWeekStart;
        });
      },
      selectedShiftIds: _selectedShiftIds,
      onShiftSelectionChanged: _isAdmin && _isSelectionMode
          ? (shiftId, isSelected) =>
              _onShiftSelectionChanged(shiftId, isSelected)
          : null,
      isSelectionMode: _isAdmin && _isSelectionMode,
    );

    // When filtering by teacher, show only that person and add a navigation hint
    if (_selectedTeacherFilter != null && _selectedTeacherFilter!.isNotEmpty) {
      final name = _getSelectedTeacherName();
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
            child: Row(
              children: [
                Icon(Icons.info_outline,
                    size: 16, color: const Color(0xff0386FF)),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    AppLocalizations.of(context)!
                        .shiftFilterHint(name, shifts.length),
                    style: GoogleFonts.inter(
                      fontSize: 12,
                      color: const Color(0xff6B7280),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Expanded(child: grid),
        ],
      );
    }
    return grid;
  }

  void _showCreateShiftDialogWithPrefill({
    required String userId, // This is the user email
    required DateTime date,
    required TimeOfDay time,
    ShiftCategory? category,
  }) {
    // Find the teacher/leader by email to get their ID
    Employee? teacher;
    try {
      teacher = _availableTeachers.firstWhere(
        (t) => t.email == userId,
      );
    } catch (e) {
      try {
        teacher = _availableLeaders.firstWhere(
          (l) => l.email == userId,
        );
      } catch (e2) {
        AppLogger.error('ShiftManagement: Teacher/leader not found: $userId');
      }
    }

    if (teacher == null) {
      // Fallback: show dialog without pre-selection
      _showCreateShiftDialog(category: category);
      return;
    }

    // Use email directly as initialTeacherId - the dialog will match by email
    // This is more reliable than using documentId
    AppLogger.debug(
        'ShiftManagement: Pre-filling shift dialog with teacher: ${teacher.email}');

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) => CreateShiftDialog(
        initialTeacherId:
            teacher!.email, // Use email directly for better matching
        initialDate: date,
        initialTime: time,
        initialCategory: category, // Pass category to pre-select shift type
        onShiftCreated: () {
          _loadShiftData();
          _loadShiftStatistics();
        },
      ),
    );
  }

  Widget _buildSelectableShiftList(List<TeachingShift> shifts) {
    if (_isLoading) {
      return const Center(child: CircularProgressIndicator());
    }

    if (shifts.isEmpty) {
      return Center(
        child: Text(
          AppLocalizations.of(context)!.formNoResults,
          style: GoogleFonts.inter(
            fontSize: 18,
            fontWeight: FontWeight.w600,
            color: const Color(0xff6B7280),
          ),
        ),
      );
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        return SizedBox(
          width: constraints.maxWidth,
          child: Column(
            children: [
              _buildSelectableShiftListHeader(),
              const Divider(height: 1, color: Color(0xffE2E8F0)),
              Expanded(
                child: ListView.separated(
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: shifts.length,
                  itemBuilder: (context, index) =>
                      _buildSelectableShiftListRow(shifts[index]),
                  separatorBuilder: (context, index) =>
                      const Divider(height: 1, color: Color(0xffE2E8F0)),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildSelectableShiftListHeader() {
    final l10n = AppLocalizations.of(context)!;

    return Container(
      color: const Color(0xffF8FAFC),
      height: 52,
      child: Row(
        children: [
          _buildSelectableShiftCell(l10n.shiftName, width: 220, isHeader: true),
          _buildSelectableShiftCell(l10n.roleTeacher,
              width: 150, isHeader: true),
          _buildSelectableShiftCell(l10n.shiftSubject,
              width: 130, isHeader: true),
          _buildSelectableShiftCell(l10n.shiftStudents,
              width: 180, isHeader: true),
          _buildSelectableShiftCell(l10n.shiftSchedule,
              width: 205, isHeader: true),
          _buildSelectableShiftCell(l10n.userStatus,
              width: 110, isHeader: true, textAlign: TextAlign.center),
          _buildSelectableShiftCell(l10n.payment,
              width: 95, isHeader: true, textAlign: TextAlign.end),
          _buildSelectableShiftCell(l10n.timesheetActions,
              width: 150, isHeader: true, textAlign: TextAlign.center),
        ],
      ),
    );
  }

  Widget _buildSelectableShiftListRow(TeachingShift shift) {
    final isRecurring =
        (shift.recurrenceSeriesId?.trim().isNotEmpty ?? false) ||
            shift.recurrence != RecurrencePattern.none ||
            shift.enhancedRecurrence.type != EnhancedRecurrenceType.none;

    return SizedBox(
      height: 64,
      child: Row(
        children: [
          SizedBox(
            width: 220,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SelectableText(
                          shift.displayName,
                          maxLines: 1,
                          style: GoogleFonts.inter(
                            color: const Color(0xff374151),
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        if (shift.createdByName.trim().isNotEmpty)
                          SelectableText(
                            '${AppLocalizations.of(context)!.createdBy}: ${shift.createdByName.trim()}',
                            maxLines: 1,
                            style: GoogleFonts.inter(
                              color: const Color(0xff64748B),
                              fontSize: 10,
                            ),
                          ),
                      ],
                    ),
                  ),
                  if (isRecurring)
                    Padding(
                      padding: const EdgeInsets.only(left: 6),
                      child: SelectableText(
                        AppLocalizations.of(context)!.series,
                        style: GoogleFonts.inter(
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          color: const Color(0xff7C3AED),
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          _buildSelectableShiftCell(shift.teacherName, width: 150),
          _buildSelectableShiftCell(_formatShiftSubjectOrRole(shift),
              width: 130),
          _buildSelectableShiftCell(_formatShiftStudentsOrRole(shift),
              width: 180),
          _buildSelectableShiftCell(_formatShiftSchedule(shift), width: 205),
          _buildSelectableShiftStatusCell(shift.status.name),
          _buildSelectableShiftCell(
            '\$${(_shiftPayments[shift.id] ?? shift.totalPayment).toStringAsFixed(2)}',
            width: 95,
            textAlign: TextAlign.end,
            color: const Color(0xff059669),
            fontWeight: FontWeight.w600,
          ),
          SizedBox(
            width: 150,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              mainAxisSize: MainAxisSize.min,
              children: [
                IconButton(
                  onPressed: () => _showShiftDetails(shift),
                  icon: const Icon(Icons.visibility, size: 20),
                  color: const Color(0xff0386FF),
                  tooltip: AppLocalizations.of(context)!.shiftViewDetails,
                ),
                if (_isAdmin && shift.status == ShiftStatus.scheduled)
                  IconButton(
                    onPressed: () => _editShift(shift),
                    icon: const Icon(Icons.edit, size: 20),
                    color: const Color(0xffF59E0B),
                    tooltip: AppLocalizations.of(context)!.editShift,
                  ),
                if (_isAdmin)
                  IconButton(
                    onPressed: () => _deleteShift(shift),
                    icon: const Icon(Icons.delete, size: 20),
                    color: const Color(0xffEF4444),
                    tooltip: AppLocalizations.of(context)!.deleteShift,
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSelectableShiftCell(
    String value, {
    required double width,
    bool isHeader = false,
    TextAlign textAlign = TextAlign.start,
    Color? color,
    FontWeight? fontWeight,
  }) {
    return SizedBox(
      width: width,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Align(
          alignment: textAlign == TextAlign.end
              ? Alignment.centerRight
              : textAlign == TextAlign.center
                  ? Alignment.center
                  : Alignment.centerLeft,
          child: SelectableText(
            value,
            maxLines: 1,
            textAlign: textAlign,
            style: GoogleFonts.inter(
              fontSize: isHeader ? 12 : 13,
              fontWeight:
                  fontWeight ?? (isHeader ? FontWeight.w600 : FontWeight.w400),
              color: color ?? const Color(0xff374151),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildSelectableShiftStatusCell(String status) {
    Color color;
    switch (status.toLowerCase()) {
      case 'scheduled':
        color = const Color(0xff0386FF);
        break;
      case 'active':
        color = const Color(0xff10B981);
        break;
      case 'missed':
        color = const Color(0xffEF4444);
        break;
      case 'cancelled':
        color = const Color(0xffF59E0B);
        break;
      default:
        color = const Color(0xff6B7280);
    }

    return _buildSelectableShiftCell(
      status.toUpperCase(),
      width: 110,
      textAlign: TextAlign.center,
      color: color,
      fontWeight: FontWeight.w600,
    );
  }

  String _formatShiftSchedule(TeachingShift shift) {
    final start = shift.shiftStart;
    final end = shift.shiftEnd;
    return '${start.day}/${start.month}/${start.year} ${start.hour.toString().padLeft(2, '0')}:${start.minute.toString().padLeft(2, '0')} - ${end.hour.toString().padLeft(2, '0')}:${end.minute.toString().padLeft(2, '0')}';
  }

  String _formatShiftSubjectOrRole(TeachingShift shift) {
    if (shift.category == ShiftCategory.teaching) {
      return shift.subjectDisplayName ??
          AppLocalizations.of(context)!.shiftRoleGeneral;
    }

    final l10n = AppLocalizations.of(context)!;
    const roleKeys = <String, String>{
      'admin': 'administration',
      'coordination': 'coordination',
      'meeting': 'meeting',
      'training': 'training',
      'planning': 'planning',
      'outreach': 'outreach',
    };
    switch (roleKeys[shift.leaderRole]) {
      case 'administration':
        return l10n.shiftRoleAdministration;
      case 'coordination':
        return l10n.shiftRoleCoordination;
      case 'meeting':
        return l10n.meeting;
      case 'training':
        return l10n.shiftRoleTraining;
      case 'planning':
        return l10n.shiftRolePlanning;
      case 'outreach':
        return l10n.shiftRoleOutreach;
      default:
        return l10n.leaderDuty;
    }
  }

  String _formatShiftStudentsOrRole(TeachingShift shift) {
    if (shift.category == ShiftCategory.teaching) {
      return shift.studentNames.join(', ');
    }

    switch (shift.category) {
      case ShiftCategory.leadership:
        return AppLocalizations.of(context)!.shiftRoleLeadership;
      case ShiftCategory.meeting:
        return AppLocalizations.of(context)!.meeting;
      case ShiftCategory.training:
        return AppLocalizations.of(context)!.shiftRoleTraining;
      case ShiftCategory.teaching:
        return AppLocalizations.of(context)!.shiftTeacher;
    }
  }

  Widget _buildShiftDataGrid(List<TeachingShift> shifts) {
    if (_isLoading) {
      return const Center(child: CircularProgressIndicator());
    }

    if (shifts.isEmpty) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              Icons.event_busy,
              size: 64,
              color: Colors.grey[400],
            ),
            const SizedBox(height: 16),
            Text(
              _searchQuery.isEmpty
                  ? 'No shifts found'
                  : 'No shifts found for "$_searchQuery"',
              style: GoogleFonts.inter(
                fontSize: 18,
                fontWeight: FontWeight.w600,
                color: const Color(0xff6B7280),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              _searchQuery.isEmpty
                  ? 'Create your first shift to get started'
                  : 'Try searching with a different teacher name',
              style: GoogleFonts.inter(
                fontSize: 14,
                color: const Color(0xff9CA3AF),
              ),
            ),
          ],
        ),
      );
    }

    return SfDataGridTheme(
      data: const SfDataGridThemeData(
        headerColor: Color(0xffF8FAFC),
        gridLineColor: Color(0xffE2E8F0),
        gridLineStrokeWidth: 1,
      ),
      child: SfDataGrid(
        key: _dataGridKey,
        source: ShiftDataSource(
          shifts: shifts,
          shiftPayments: _shiftPayments,
          onViewDetails: _showShiftDetails,
          onEditShift: _editShift,
          onDeleteShift: _deleteShift,
          isSelectionMode: _isSelectionMode,
          selectedShiftIds: _selectedShiftIds,
          onSelectionChanged: _onShiftSelectionChanged,
          isAdmin: _isAdmin,
          context: context,
        ),
        columns: [
          if (_isSelectionMode && _isAdmin)
            GridColumn(
              columnName: 'checkbox',
              width: 60,
              label: Container(
                padding: const EdgeInsets.all(16),
                alignment: Alignment.center,
                child: Checkbox(
                  value: _selectedShiftIds.isNotEmpty &&
                      _selectedShiftIds.length == _getCurrentShifts().length,
                  tristate: true,
                  onChanged: _selectAllShifts,
                ),
              ),
            ),
          GridColumn(
            columnName: 'shiftName',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.centerLeft,
              child: SelectableText(
                AppLocalizations.of(context)!.shiftName,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'teacher',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.centerLeft,
              child: SelectableText(
                AppLocalizations.of(context)!.roleTeacher,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'subject',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.centerLeft,
              child: SelectableText(
                AppLocalizations.of(context)!.shiftSubject,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'students',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.centerLeft,
              child: SelectableText(
                AppLocalizations.of(context)!.shiftStudents,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'schedule',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.centerLeft,
              child: SelectableText(
                AppLocalizations.of(context)!.shiftSchedule,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'status',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.center,
              child: SelectableText(
                AppLocalizations.of(context)!.userStatus,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'payment',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.centerRight,
              child: SelectableText(
                AppLocalizations.of(context)!.payment,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
          GridColumn(
            columnName: 'actions',
            label: Container(
              padding: const EdgeInsets.all(16),
              alignment: Alignment.center,
              child: SelectableText(
                AppLocalizations.of(context)!.timesheetActions,
                style: GoogleFonts.inter(
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff374151),
                ),
              ),
            ),
          ),
        ],
        rowHeight: 70,
        headerRowHeight: 60,
        gridLinesVisibility: GridLinesVisibility.both,
        headerGridLinesVisibility: GridLinesVisibility.both,
        columnWidthMode: ColumnWidthMode.fill,
        selectionMode: SelectionMode.none,
      ),
    );
  }

  void _showCreateShiftDialog({ShiftCategory? category}) {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) => CreateShiftDialog(
        onShiftCreated: () {
          _loadShiftData();
          _loadShiftStatistics();
        },
        initialCategory: category, // Pass category to pre-select shift type
      ),
    );
  }

  void _showShiftDetails(TeachingShift shift) {
    showDialog(
      context: context,
      builder: (context) => ShiftDetailsDialog(shift: shift),
    );
  }

  void _editShift(TeachingShift shift) async {
    final isRecurring = shift.recurrenceSeriesId != null &&
            shift.recurrenceSeriesId!.trim().isNotEmpty ||
        shift.recurrence != RecurrencePattern.none ||
        shift.enhancedRecurrence.type != EnhancedRecurrenceType.none;

    if (!isRecurring) {
      _showQuickEditDialog(shift);
      return;
    }

    final selection = await showDialog<ShiftEditOptionsResult>(
      context: context,
      builder: (context) => ShiftEditOptionsDialog(shift: shift),
    );
    if (selection == null || !mounted) return;

    switch (selection.mode) {
      case ShiftEditOptionMode.single:
        _showQuickEditDialog(shift);
        return;
      case ShiftEditOptionMode.series:
        await _openBulkEditForSeries(shift);
        return;
      case ShiftEditOptionMode.studentAll:
        if (selection.studentId == null) return;
        await _openBulkEditForStudent(selection.studentId!);
        return;
      case ShiftEditOptionMode.studentTimeRange:
        if (selection.studentId == null ||
            selection.startTime == null ||
            selection.endTime == null) {
          return;
        }
        await _openBulkEditForStudentTimeRange(
          selection.studentId!,
          selection.startTime!,
          selection.endTime!,
        );
        return;
    }
  }

  void _showQuickEditDialog(TeachingShift shift) {
    showDialog(
      context: context,
      builder: (context) => QuickEditShiftPopup(
        shift: shift,
        onSaved: () {
          _loadShiftData();
          _loadShiftStatistics();
        },
        onDeleted: () {
          _loadShiftData();
          _loadShiftStatistics();
        },
        onOpenFullEditor: () => _openFullShiftEditor(shift),
      ),
    );
  }

  List<Employee> _allAssignableTeachers() {
    final byId = <String, Employee>{};
    for (final t in [..._availableTeachers, ..._availableLeaders]) {
      final id = t.documentId.trim();
      if (id.isNotEmpty) byId[id] = t;
    }
    final list = byId.values.toList();
    list.sort((a, b) {
      final an = '${a.firstName} ${a.lastName}'.toLowerCase();
      final bn = '${b.firstName} ${b.lastName}'.toLowerCase();
      return an.compareTo(bn);
    });
    return list;
  }

  Future<void> _openBulkEditDialog(List<TeachingShift> shifts) async {
    final scheduled =
        shifts.where((s) => s.status == ShiftStatus.scheduled).toList();

    if (scheduled.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content:
              Text(AppLocalizations.of(context)!.noScheduledShiftsFoundToEdit),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    if (scheduled.length != shifts.length && mounted) {
      final ignored = shifts.length - scheduled.length;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
              'Editing ${scheduled.length} shift(s). $ignored non-scheduled shift(s) ignored.'),
          backgroundColor: Colors.orange,
          duration: const Duration(seconds: 3),
        ),
      );
    }

    if (!mounted) return;
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) => BulkEditShiftDialog(
        shifts: scheduled,
        teachers: _allAssignableTeachers(),
        students: _availableStudents,
        subjects: _availableSubjects,
        updateSeriesTemplate: true,
        onApplied: () {
          _loadShiftData();
          _loadShiftStatistics();
        },
      ),
    );
  }

  Future<void> _openBulkEditForSeries(TeachingShift shift) async {
    if (!mounted) return;
    _showBlockingLoading('Loading series…');
    try {
      final series = await ShiftService.getRecurringSeriesByShift(shift.id);
      if (!mounted) return;
      Navigator.pop(context);
      if (series == null || series.shifts.isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content:
                Text(AppLocalizations.of(context)!.unableToLoadSeriesShifts),
            backgroundColor: Colors.red,
          ),
        );
        return;
      }
      await _openBulkEditDialog(series.shifts);
    } catch (e) {
      if (!mounted) return;
      Navigator.pop(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context)!.failedToLoadSeriesE),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  Future<void> _openBulkEditForStudent(String studentId) async {
    if (!mounted) return;
    _showBlockingLoading('Loading student shifts…');
    try {
      final shifts = await ShiftService.findShiftsForBulkEdit(
        studentId: studentId,
      );
      if (!mounted) return;
      Navigator.pop(context);
      await _openBulkEditDialog(shifts);
    } catch (e) {
      if (!mounted) return;
      Navigator.pop(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content:
              Text(AppLocalizations.of(context)!.failedToLoadStudentShiftsE),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  Future<void> _openBulkEditForStudentTimeRange(
    String studentId,
    TimeOfDay start,
    TimeOfDay end,
  ) async {
    if (!mounted) return;
    _showBlockingLoading('Loading time-range shifts…');
    try {
      final shifts = await ShiftService.getStudentShiftsByTimeRange(
        studentId,
        start,
        end,
      );
      if (!mounted) return;
      Navigator.pop(context);
      await _openBulkEditDialog(shifts);
    } catch (e) {
      if (!mounted) return;
      Navigator.pop(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content:
              Text(AppLocalizations.of(context)!.failedToLoadTimeRangeShifts),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  void _showBlockingLoading(String message) {
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        content: Row(
          children: [
            const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                message,
                style: GoogleFonts.inter(fontWeight: FontWeight.w600),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _openFullShiftEditor(TeachingShift shift) {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) => CreateShiftDialog(
        shift: shift,
        onShiftCreated: () {
          _loadShiftData();
          _loadShiftStatistics();
        },
      ),
    );
  }

  void _deleteShift(TeachingShift shift) async {
    // A class that already started is a record: offer cancelling instead.
    if (!ShiftService.canDeleteShift(shift)) {
      final cancelled = await showPastClassDialog(context, shift);
      if (cancelled && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(AppLocalizations.of(context)!.classCancelledRecord),
            backgroundColor: Colors.green,
          ),
        );
        _loadShiftStatistics();
        _loadShiftData();
      }
      return;
    }

    final isPossiblyRecurring = (shift.recurrenceSeriesId != null &&
            shift.recurrenceSeriesId!.trim().isNotEmpty) ||
        shift.templateId != null ||
        shift.generatedFromTemplate ||
        shift.recurrence != RecurrencePattern.none ||
        shift.enhancedRecurrence.type != EnhancedRecurrenceType.none;

    _DeleteShiftScope? scope;

    if (!isPossiblyRecurring) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(
            AppLocalizations.of(context)!.deleteShift,
            style: GoogleFonts.inter(fontWeight: FontWeight.w600),
          ),
          content: Text(
            AppLocalizations.of(context)!.deleteShiftConfirm(shift.displayName),
            style: GoogleFonts.inter(),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(
                AppLocalizations.of(context)!.commonCancel,
                style: GoogleFonts.inter(color: const Color(0xff6B7280)),
              ),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(context, true),
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.red,
                foregroundColor: Colors.white,
              ),
              child: Text(
                AppLocalizations.of(context)!.commonDelete,
                style: GoogleFonts.inter(fontWeight: FontWeight.w600),
              ),
            ),
          ],
        ),
      );
      if (confirmed == true) scope = _DeleteShiftScope.single;
    } else {
      scope = await showDialog<_DeleteShiftScope>(
        context: context,
        builder: (context) => FutureBuilder<List<TeachingShift>>(
          future: ShiftService.getRelatedShiftsForDelete(shift),
          builder: (context, snapshot) {
            final related = snapshot.data ?? const <TeachingShift>[];
            final futureScheduled = related
                .where((s) =>
                    s.status == ShiftStatus.scheduled &&
                    ShiftService.canDeleteShift(s) &&
                    !s.shiftStart.isBefore(shift.shiftStart))
                .toList();
            final canDeleteFuture = futureScheduled.length > 1;

            return AlertDialog(
              title: Text(
                AppLocalizations.of(context)!.deleteShift,
                style: GoogleFonts.inter(fontWeight: FontWeight.w600),
              ),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    AppLocalizations.of(context)!
                        .deleteShiftConfirm(shift.displayName),
                    style: GoogleFonts.inter(),
                  ),
                  const SizedBox(height: 10),
                  if (snapshot.connectionState == ConnectionState.waiting)
                    Row(
                      children: [
                        const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            AppLocalizations.of(context)!
                                .checkingRecurringSeries,
                            style: GoogleFonts.inter(
                              fontSize: 12,
                              color: const Color(0xff6B7280),
                            ),
                          ),
                        ),
                      ],
                    )
                  else if (canDeleteFuture)
                    Text(
                      AppLocalizations.of(context)!
                          .deleteShiftSeriesOptionsHint(futureScheduled.length),
                      style: GoogleFonts.inter(
                        fontSize: 12,
                        color: const Color(0xff6B7280),
                      ),
                    )
                  else
                    Text(
                      AppLocalizations.of(context)!.userDeleteCannotUndo,
                      style: GoogleFonts.inter(
                        fontSize: 12,
                        color: const Color(0xff6B7280),
                      ),
                    ),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: Text(
                    AppLocalizations.of(context)!.commonCancel,
                    style: GoogleFonts.inter(color: const Color(0xff6B7280)),
                  ),
                ),
                TextButton(
                  onPressed: () =>
                      Navigator.pop(context, _DeleteShiftScope.single),
                  child: Text(
                    AppLocalizations.of(context)!.deleteThisShift,
                    style: GoogleFonts.inter(
                      fontWeight: FontWeight.w700,
                      color: Colors.red,
                    ),
                  ),
                ),
                if (canDeleteFuture)
                  ElevatedButton(
                    onPressed: () => Navigator.pop(
                      context,
                      _DeleteShiftScope.thisAndFuture,
                    ),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.red,
                      foregroundColor: Colors.white,
                    ),
                    child: Text(
                      AppLocalizations.of(context)!
                          .deleteThisAndFuture(futureScheduled.length),
                      style: GoogleFonts.inter(fontWeight: FontWeight.w700),
                    ),
                  ),
              ],
            );
          },
        ),
      );
    }

    if (scope == null) return;

    try {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            scope == _DeleteShiftScope.thisAndFuture
                ? AppLocalizations.of(context)!.deletingFutureShifts
                : AppLocalizations.of(context)!.deletingShift,
          ),
          backgroundColor: Colors.orange,
          duration: const Duration(seconds: 2),
        ),
      );

      if (scope == _DeleteShiftScope.single) {
        await ShiftService.deleteShift(shift.id);
      } else {
        final related = await ShiftService.getRelatedShiftsForDelete(shift);
        final ids = related
            .where((s) =>
                s.status == ShiftStatus.scheduled &&
                ShiftService.canDeleteShift(s) &&
                !s.shiftStart.isBefore(shift.shiftStart))
            .map((s) => s.id)
            .toList();
        if (ids.isEmpty) {
          if (!mounted) return;
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                  AppLocalizations.of(context)!.noScheduledShiftsFoundToDelete),
              backgroundColor: Colors.orange,
            ),
          );
          return;
        }
        await ShiftService.deleteMultipleShifts(ids);
        final templateId = related.map((s) => s.templateId).firstWhere(
                (id) => id != null && id.trim().isNotEmpty,
                orElse: () => null) ??
            shift.templateId;
        if (templateId != null && templateId.trim().isNotEmpty) {
          await ShiftService.deactivateShiftTemplate(
            templateId,
            reason: 'this_and_future_deleted',
          );
        }
      }

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            scope == _DeleteShiftScope.thisAndFuture
                ? AppLocalizations.of(context)!.futureShiftsDeletedSuccessfully
                : AppLocalizations.of(context)!.shiftDeletedSuccessfully,
          ),
          backgroundColor: Colors.green,
        ),
      );
      _loadShiftStatistics();
      _loadShiftData();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context)!.errorDeletingShiftE),
          backgroundColor: Colors.red,
        ),
      );
    }
  }

  void _toggleSelectionMode() {
    setState(() {
      _isSelectionMode = !_isSelectionMode;
      if (!_isSelectionMode) {
        _selectedShiftIds.clear();
      }
    });
  }

  void _onShiftSelectionChanged(String shiftId, bool isSelected) {
    setState(() {
      if (isSelected) {
        _selectedShiftIds.add(shiftId);
      } else {
        _selectedShiftIds.remove(shiftId);
      }
    });
  }

  Future<void> _deleteSelectedShifts() async {
    if (_selectedShiftIds.isEmpty) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          AppLocalizations.of(context)!.deleteMultipleShifts,
          style: GoogleFonts.inter(fontWeight: FontWeight.w600),
        ),
        content: Text(
          'Are you sure you want to delete ${_selectedShiftIds.length} selected shifts? This action cannot be undone.',
          style: GoogleFonts.inter(),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(
              AppLocalizations.of(context)!.commonCancel,
              style: GoogleFonts.inter(color: const Color(0xff6B7280)),
            ),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(context, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
            ),
            child: Text(
              AppLocalizations.of(context)!.deleteAll,
              style: GoogleFonts.inter(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      try {
        // Show loading state
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(AppLocalizations.of(context)!
                  .shiftDeletingCount(_selectedShiftIds.length)),
              backgroundColor: Colors.orange,
              duration: const Duration(seconds: 2),
            ),
          );
        }

        // Delete all selected shifts; classes that already started are kept
        final keptStarted =
            await ShiftService.deleteMultipleShifts(_selectedShiftIds.toList());

        if (mounted) {
          setState(() {
            _selectedShiftIds.clear();
            _isSelectionMode = false;
          });

          final l10n = AppLocalizations.of(context)!;
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(keptStarted == 0
                  ? l10n.allSelectedShiftsDeletedSuccessfully
                  : l10n.shiftsKeptStarted(keptStarted)),
              backgroundColor: keptStarted == 0 ? Colors.green : Colors.orange,
            ),
          );
          _loadShiftData();
          // Force refresh statistics
          _loadShiftStatistics();
        }
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(AppLocalizations.of(context)!.errorDeletingShiftsE),
              backgroundColor: Colors.red,
            ),
          );
        }
      }
    }
  }

  Future<void> _editSelectedShifts() async {
    if (_selectedShiftIds.isEmpty) return;

    final selected = _allShifts
        .where((shift) => _selectedShiftIds.contains(shift.id))
        .toList();
    if (selected.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context)!.noShiftsSelected),
          backgroundColor: Colors.orange,
        ),
      );
      return;
    }

    // If a single shift is selected, reuse the standard single-shift edit flow
    // (which includes timezone selection and avoids bulk-only UX).
    if (selected.length == 1) {
      _editShift(selected.first);
      return;
    }

    await _openBulkEditDialog(selected);
  }

  Future<void> _showBulkRecordingPermissionDialog() async {
    final l10n = AppLocalizations.of(context)!;
    final result = await showDialog<BulkRecordingPermissionResult>(
      context: context,
      barrierDismissible: false,
      builder: (context) => BulkRecordingPermissionDialog(
        allShifts: _allShifts,
        selectedShiftIds: _selectedShiftIds,
        teachers: _availableTeachers,
        students: _availableStudents,
      ),
    );

    if (result == null || result.shifts.isEmpty) return;

    final shiftIds = result.shifts.map((shift) => shift.id).toList();
    if (!mounted) return;

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(l10n.bulkClassRecordingUpdating(shiftIds.length)),
        backgroundColor: const Color(0xFFF59E0B),
        behavior: SnackBarBehavior.floating,
      ),
    );

    try {
      final updatedCount = await ClassVideoService.bulkSetRecordingEnabled(
        shiftIds: shiftIds,
        enabled: result.enabled,
      );

      if (!mounted) return;
      setState(() {
        _selectedShiftIds.clear();
        _isSelectionMode = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            result.enabled
                ? l10n.bulkClassRecordingEnabledSuccess(updatedCount)
                : l10n.bulkClassRecordingDisabledSuccess(updatedCount),
          ),
          backgroundColor: const Color(0xFF10B981),
          behavior: SnackBarBehavior.floating,
        ),
      );
      _loadShiftStatistics();
      _loadShiftData();
    } catch (e) {
      AppLogger.error('ShiftManagement: bulk recording update failed: $e');
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(l10n.bulkClassRecordingUpdateFailed),
          backgroundColor: Colors.red,
          behavior: SnackBarBehavior.floating,
        ),
      );
    }
  }

  List<TeachingShift> _getCurrentShifts() {
    switch (_tabController.index) {
      case 0:
        return _allShifts;
      case 1:
        return _todayShifts;
      case 2:
        return _upcomingShifts;
      case 3:
        return _activeShifts;
      default:
        return _allShifts;
    }
  }

  void _selectAllShifts(bool? value) {
    setState(() {
      if (value == true) {
        // Select all shifts in current tab
        _selectedShiftIds.addAll(_getCurrentShifts().map((shift) => shift.id));
      } else {
        // Deselect all
        _selectedShiftIds.clear();
      }
    });
  }

  String _getTeacherDisplayName(String email) {
    final l10n = AppLocalizations.of(context)!;
    final teacher = _availableTeachers.firstWhere(
      (t) => t.email == email,
      orElse: () => Employee(
        firstName: l10n.commonUnknown,
        lastName: l10n.roleTeacher,
        email: email,
        countryCode: '',
        mobilePhone: '',
        userType: 'teacher',
        title: AppLocalizations.of(context)!.roleTeacher,
        employmentStartDate: '',
        kioskCode: '',
        dateAdded: '',
        lastLogin: '',
        documentId: '', // Add missing documentId parameter
      ),
    );
    return '${teacher.firstName} ${teacher.lastName}';
  }

  void _showTeacherSearchDialog() {
    showDialog(
      context: context,
      builder: (BuildContext context) {
        return _TeacherSearchDialog(
          teachers: _availableTeachers,
          onTeacherSelected: (email) {
            setState(() {
              _selectedTeacherForDeletion = email.isEmpty ? null : email;
            });
          },
          currentlySelected: _selectedTeacherForDeletion,
        );
      },
    );
  }

  Future<void> _deleteTeacherShifts() async {
    if (_selectedTeacherForDeletion == null) return;

    // Find the selected teacher
    final selectedTeacher = _availableTeachers.firstWhere(
      (teacher) => teacher.email == _selectedTeacherForDeletion,
    );

    // Get the teacher's document ID
    final teacherId = _teacherEmailToIdMap[_selectedTeacherForDeletion];
    if (teacherId == null) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(AppLocalizations.of(context)!.teacherIdNotFound),
            backgroundColor: Colors.red,
          ),
        );
      }
      return;
    }

    // Count shifts for this teacher
    final teacherShifts =
        _allShifts.where((shift) => shift.teacherId == teacherId).length;

    if (teacherShifts == 0) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
                'No shifts found for ${selectedTeacher.firstName} ${selectedTeacher.lastName}'),
            backgroundColor: Colors.orange,
          ),
        );
      }
      return;
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: Colors.red.withOpacity(0.1),
                borderRadius: BorderRadius.circular(8),
              ),
              child: const Icon(
                Icons.warning_amber_rounded,
                color: Colors.red,
                size: 24,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Text(
                AppLocalizations.of(context)!.deleteAllTeacherShifts,
                style: GoogleFonts.inter(
                  fontSize: 20,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff111827),
                ),
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              AppLocalizations.of(context)!
                  .confirmDeleteAllTeacherShiftsMessage,
              style: GoogleFonts.inter(
                fontSize: 16,
                color: const Color(0xff374151),
              ),
            ),
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: const Color(0xffFEF3C7),
                borderRadius: BorderRadius.circular(8),
                border:
                    Border.all(color: const Color(0xffF59E0B).withOpacity(0.3)),
              ),
              child: Row(
                children: [
                  CircleAvatar(
                    radius: 20,
                    backgroundColor: const Color(0xffF59E0B),
                    child: Text(
                      '${selectedTeacher.firstName[0]}${selectedTeacher.lastName[0]}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '${selectedTeacher.firstName} ${selectedTeacher.lastName}',
                          style: GoogleFonts.inter(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                            color: const Color(0xff92400E),
                          ),
                        ),
                        Text(
                          selectedTeacher.email,
                          style: GoogleFonts.inter(
                            fontSize: 14,
                            color: const Color(0xff92400E).withOpacity(0.8),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.red.withOpacity(0.1),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                children: [
                  const Icon(
                    Icons.info_outline,
                    color: Colors.red,
                    size: 20,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      AppLocalizations.of(context)!
                          .teachershiftsShiftsWillBePermanentlyDeleted,
                      style: GoogleFonts.inter(
                        fontSize: 14,
                        color: Colors.red,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(
              AppLocalizations.of(context)!.commonCancel,
              style: GoogleFonts.inter(
                color: const Color(0xff6B7280),
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const SizedBox(width: 8),
          ElevatedButton.icon(
            onPressed: () => Navigator.pop(context, true),
            icon: const Icon(Icons.delete, size: 18),
            label: Text(
              AppLocalizations.of(context)!.deleteAllTeachershifts,
              style: GoogleFonts.inter(fontWeight: FontWeight.w600),
            ),
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
            ),
          ),
        ],
      ),
    );

    if (confirmed == true) {
      try {
        // Show loading state
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                  'Deleting upcoming classes for ${selectedTeacher.firstName} ${selectedTeacher.lastName}...'),
              backgroundColor: Colors.orange,
              duration: const Duration(seconds: 3),
            ),
          );
        }

        // Delete all shifts for the teacher
        final deletedCount =
            await ShiftService.deleteAllShiftsByTeacher(teacherId);

        if (mounted) {
          setState(() {
            _selectedTeacherForDeletion = null; // Reset selection
          });

          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                  'Deleted $deletedCount upcoming classes for ${selectedTeacher.firstName} ${selectedTeacher.lastName}. Past classes were kept.'),
              backgroundColor: Colors.green,
              duration: const Duration(seconds: 3),
            ),
          );

          // Force refresh both statistics and shift data
          _loadShiftStatistics();
          _loadShiftData();
        }
      } catch (e) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                  AppLocalizations.of(context)!.errorDeletingTeacherShiftsE),
              backgroundColor: Colors.red,
              duration: const Duration(seconds: 3),
            ),
          );
        }
      }
    }
  }

  Future<void> _showDuplicateWeekDialog() async {
    DateTime targetWeekStart = _currentWeekStart.add(const Duration(days: 7));

    showDialog(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
          title: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: const Color(0xff0386FF).withOpacity(0.1),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: const Icon(
                  Icons.copy_all,
                  color: Color(0xff0386FF),
                  size: 24,
                ),
              ),
              const SizedBox(width: 12),
              Text(
                AppLocalizations.of(context)!.duplicateWeek,
                style: GoogleFonts.inter(
                  fontSize: 18,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                AppLocalizations.of(context)!.copyAllShiftsFromCurrentWeek,
                style: GoogleFonts.inter(
                    fontSize: 14, color: const Color(0xff6B7280)),
              ),
              const SizedBox(height: 16),
              Text(
                AppLocalizations.of(context)!.sourceWeek,
                style: GoogleFonts.inter(
                    fontWeight: FontWeight.w600, fontSize: 13),
              ),
              const SizedBox(height: 4),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xffF3F4F6),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  '${DateFormat('MMM d').format(_currentWeekStart)} - ${DateFormat('MMM d, yyyy').format(_currentWeekStart.add(const Duration(days: 6)))}',
                  style: GoogleFonts.inter(fontWeight: FontWeight.w500),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                AppLocalizations.of(context)!.targetWeek,
                style: GoogleFonts.inter(
                    fontWeight: FontWeight.w600, fontSize: 13),
              ),
              const SizedBox(height: 4),
              InkWell(
                onTap: () async {
                  final date = await showDatePicker(
                    context: context,
                    initialDate: targetWeekStart,
                    firstDate:
                        DateTime.now().subtract(const Duration(days: 30)),
                    lastDate: DateTime.now().add(const Duration(days: 365)),
                  );
                  if (date != null) {
                    final monday =
                        date.subtract(Duration(days: date.weekday - 1));
                    setDialogState(() => targetWeekStart = monday);
                  }
                },
                borderRadius: BorderRadius.circular(8),
                child: Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    border: Border.all(color: const Color(0xffD1D5DB)),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Row(
                    children: [
                      Text(
                        '${DateFormat('MMM d').format(targetWeekStart)} - ${DateFormat('MMM d, yyyy').format(targetWeekStart.add(const Duration(days: 6)))}',
                        style: GoogleFonts.inter(fontWeight: FontWeight.w500),
                      ),
                      const Spacer(),
                      const Icon(Icons.calendar_today,
                          size: 18, color: Color(0xff6B7280)),
                    ],
                  ),
                ),
              ),
              SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xffFEF3C7),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.info_outline,
                        color: Color(0xffD97706), size: 18),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'This will duplicate all shifts (${_getFilteredShiftsForCurrentWeek().length} shifts)',
                        style: GoogleFonts.inter(
                            fontSize: 12, color: const Color(0xffD97706)),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(AppLocalizations.of(context)!.commonCancel),
            ),
            ElevatedButton.icon(
              onPressed: () async {
                Navigator.pop(context);
                await _performDuplicateWeek(targetWeekStart);
              },
              icon: const Icon(Icons.copy, size: 18),
              label: Text(AppLocalizations.of(context)!.duplicate),
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xff0386FF),
                foregroundColor: Colors.white,
              ),
            ),
          ],
        ),
      ),
    );
  }

  List<TeachingShift> _getFilteredShiftsForCurrentWeek() {
    final weekEnd = _currentWeekStart.add(const Duration(days: 7));
    return _allShifts.where((shift) {
      return shift.shiftStart
              .isAfter(_currentWeekStart.subtract(const Duration(days: 1))) &&
          shift.shiftStart.isBefore(weekEnd);
    }).toList();
  }

  Future<void> _performDuplicateWeek(DateTime targetWeekStart) async {
    setState(() => _isLoading = true);
    try {
      final count =
          await ShiftService.duplicateWeek(_currentWeekStart, targetWeekStart);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
                'Duplicated $count shifts to week of ${DateFormat('MMM d').format(targetWeekStart)}'),
            backgroundColor: Colors.green,
          ),
        );
        _loadShiftData();
        _loadShiftStatistics();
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
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _showDSTAdjustmentDialog() async {
    // Show confirmation dialog for DST adjustment
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
        ),
        title: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: Colors.orange.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(8),
              ),
              child: const Icon(
                Icons.access_time,
                color: Colors.orange,
                size: 24,
              ),
            ),
            const SizedBox(width: 12),
            Text(
              AppLocalizations.of(context)!.daylightSavingTimeAdjustment,
              style: GoogleFonts.inter(
                fontSize: 20,
                fontWeight: FontWeight.w700,
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.amber.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: Colors.amber.withValues(alpha: 0.3)),
              ),
              child: Row(
                children: [
                  const Icon(Icons.warning_amber_rounded,
                      color: Colors.amber, size: 20),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      AppLocalizations.of(context)!
                          .thisWillAdjustAllFutureScheduled,
                      style: GoogleFonts.inter(
                        fontSize: 13,
                        color: Colors.amber.shade900,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
            Text(
              AppLocalizations.of(context)!.selectAdjustment,
              style: GoogleFonts.inter(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: const Color(0xff111827),
              ),
            ),
            const SizedBox(height: 12),
            // DST Options
            InkWell(
              onTap: () => _performDSTAdjustment(1),
              borderRadius: BorderRadius.circular(8),
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  border: Border.all(color: const Color(0xffE2E8F0)),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.add_circle_outline,
                        color: Color(0xff10B981), size: 24),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppLocalizations.of(context)!.springForward1Hour,
                            style: GoogleFonts.inter(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                              color: const Color(0xff111827),
                            ),
                          ),
                          Text(
                            AppLocalizations.of(context)!
                                .moveAllShifts1HourLater,
                            style: GoogleFonts.inter(
                              fontSize: 13,
                              color: const Color(0xff6B7280),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Icon(Icons.arrow_forward,
                        color: Color(0xff6B7280), size: 20),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            InkWell(
              onTap: () => _performDSTAdjustment(-1),
              borderRadius: BorderRadius.circular(8),
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  border: Border.all(color: const Color(0xffE2E8F0)),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.remove_circle_outline,
                        color: Color(0xffF59E0B), size: 24),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            AppLocalizations.of(context)!.fallBack1Hour,
                            style: GoogleFonts.inter(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                              color: const Color(0xff111827),
                            ),
                          ),
                          Text(
                            AppLocalizations.of(context)!
                                .moveAllShifts1HourEarlier,
                            style: GoogleFonts.inter(
                              fontSize: 13,
                              color: const Color(0xff6B7280),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Icon(Icons.arrow_back,
                        color: Color(0xff6B7280), size: 20),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 20),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.blue.withValues(alpha: 0.05),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(Icons.info_outline,
                      color: Color(0xff0386FF), size: 18),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      AppLocalizations.of(context)!
                          .onlyScheduledShiftsThatHavenT,
                      style: GoogleFonts.inter(
                        fontSize: 12,
                        color: const Color(0xff0386FF),
                        height: 1.4,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(
              AppLocalizations.of(context)!.commonCancel,
              style: GoogleFonts.inter(
                color: const Color(0xff6B7280),
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _performDSTAdjustment(int hours) async {
    // Close the dialog
    Navigator.pop(context);

    // Show loading dialog
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        content: Row(
          children: [
            const CircularProgressIndicator(),
            const SizedBox(width: 20),
            Text(
              hours > 0
                  ? 'Adding $hours hour to all future shifts...'
                  : 'Subtracting ${-hours} hour from all future shifts...',
              style: GoogleFonts.inter(),
            ),
          ],
        ),
      ),
    );

    try {
      // Get current user ID for tracking
      final currentUser = FirebaseAuth.instance.currentUser;

      // Call the DST adjustment service
      final result = await ShiftService.adjustAllShiftTimes(
        adjustmentHours: hours,
        onlyFutureShifts: true,
        adminUserId: currentUser?.uid,
      );

      // Close loading dialog
      if (mounted) {
        Navigator.pop(context);
      }

      // Show results dialog
      if (mounted) {
        showDialog(
          context: context,
          builder: (context) => AlertDialog(
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(16),
            ),
            title: Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: result['success'] == true
                        ? Colors.green.withValues(alpha: 0.1)
                        : Colors.red.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Icon(
                    result['success'] == true
                        ? Icons.check_circle
                        : Icons.error,
                    color:
                        result['success'] == true ? Colors.green : Colors.red,
                    size: 24,
                  ),
                ),
                const SizedBox(width: 12),
                Text(
                  AppLocalizations.of(context)!.dstAdjustmentComplete,
                  style: GoogleFonts.inter(
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  result['message'] ?? 'Adjustment completed',
                  style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                    color: const Color(0xff111827),
                  ),
                ),
                const SizedBox(height: 16),
                // Statistics
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xffF9FAFB),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: const Color(0xffE2E8F0)),
                  ),
                  child: Column(
                    children: [
                      _buildStatRow('Total Shifts Found',
                          '${result['totalShifts'] ?? 0}'),
                      const Divider(height: 16),
                      _buildStatRow(
                          'Shifts Adjusted', '${result['adjustedShifts'] ?? 0}',
                          color: Colors.green),
                      const Divider(height: 16),
                      _buildStatRow(
                          'Shifts Skipped', '${result['skippedShifts'] ?? 0}',
                          color: Colors.orange),
                    ],
                  ),
                ),
                if (result['errors'] != null &&
                    (result['errors'] as List).isNotEmpty) ...[
                  const SizedBox(height: 16),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: Colors.red.withValues(alpha: 0.05),
                      borderRadius: BorderRadius.circular(8),
                      border:
                          Border.all(color: Colors.red.withValues(alpha: 0.2)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          AppLocalizations.of(context)!.errors,
                          style: GoogleFonts.inter(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: Colors.red,
                          ),
                        ),
                        const SizedBox(height: 4),
                        ...((result['errors'] as List)
                            .take(3)
                            .map((error) => Text(
                                  AppLocalizations.of(context)!.error,
                                  style: GoogleFonts.inter(
                                    fontSize: 12,
                                    color: Colors.red.shade700,
                                  ),
                                ))),
                      ],
                    ),
                  ),
                ],
              ],
            ),
            actions: [
              ElevatedButton(
                onPressed: () {
                  Navigator.pop(context);
                  // Reload shift data to show updated times
                  _loadShiftData();
                  _loadShiftStatistics();
                },
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xff0386FF),
                  foregroundColor: Colors.white,
                ),
                child: Text(
                  AppLocalizations.of(context)!.commonDone,
                  style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                ),
              ),
            ],
          ),
        );
      }
    } catch (e) {
      // Close loading dialog
      if (mounted) {
        Navigator.pop(context);
      }

      // Show error
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(AppLocalizations.of(context)!.errorAdjustingShiftsE),
            backgroundColor: Colors.red,
            duration: const Duration(seconds: 5),
          ),
        );
      }
    }
  }

  Widget _buildStatRow(String label, String value, {Color? color}) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: GoogleFonts.inter(
            fontSize: 13,
            color: const Color(0xff6B7280),
          ),
        ),
        Text(
          value,
          style: GoogleFonts.inter(
            fontSize: 14,
            fontWeight: FontWeight.w600,
            color: color ?? const Color(0xff111827),
          ),
        ),
      ],
    );
  }
}

class ShiftDataSource extends DataGridSource {
  final List<TeachingShift> shifts;
  final Map<String, double>
      shiftPayments; // shiftId -> actual payment from timesheet
  final Function(TeachingShift) onViewDetails;
  final Function(TeachingShift) onEditShift;
  final Function(TeachingShift) onDeleteShift;
  final bool isSelectionMode;
  final Set<String> selectedShiftIds;
  final Function(String, bool) onSelectionChanged;
  final bool isAdmin;
  final BuildContext context;

  ShiftDataSource({
    required this.shifts,
    required this.shiftPayments,
    required this.onViewDetails,
    required this.onEditShift,
    required this.onDeleteShift,
    required this.isSelectionMode,
    required this.selectedShiftIds,
    required this.onSelectionChanged,
    required this.isAdmin,
    required this.context,
  });

  @override
  List<DataGridRow> get rows {
    return shifts.map<DataGridRow>((shift) {
      final cells = <DataGridCell>[];

      // Add checkbox cell if in selection mode and user is admin
      if (isSelectionMode && isAdmin) {
        cells.add(DataGridCell<bool>(
            columnName: 'checkbox',
            value: selectedShiftIds.contains(shift.id)));
      }

      // Add regular cells
      cells.addAll([
        DataGridCell<String>(columnName: 'shiftName', value: shift.displayName),
        DataGridCell<String>(columnName: 'teacher', value: shift.teacherName),
        DataGridCell<String>(
            columnName: 'subject', value: _formatSubjectOrRole(shift)),
        DataGridCell<String>(
            columnName: 'students', value: _formatStudentsOrRole(shift)),
        DataGridCell<String>(
            columnName: 'schedule', value: _formatSchedule(shift)),
        DataGridCell<String>(columnName: 'status', value: shift.status.name),
        // Use actual payment from timesheet if available, otherwise use scheduled payment
        DataGridCell<double>(
            columnName: 'payment',
            value: shiftPayments[shift.id] ?? shift.totalPayment),
        DataGridCell<TeachingShift>(columnName: 'actions', value: shift),
      ]);

      return DataGridRow(cells: cells);
    }).toList();
  }

  String _formatSchedule(TeachingShift shift) {
    final start = shift.shiftStart;
    final end = shift.shiftEnd;
    return '${start.day}/${start.month}/${start.year} ${start.hour.toString().padLeft(2, '0')}:${start.minute.toString().padLeft(2, '0')} - ${end.hour.toString().padLeft(2, '0')}:${end.minute.toString().padLeft(2, '0')}';
  }

  String _formatSubjectOrRole(TeachingShift shift) {
    if (shift.category == ShiftCategory.teaching) {
      return shift.subjectDisplayName ?? 'General';
    } else {
      // For leader shifts, show the role
      return _formatLeaderRole(shift.leaderRole) ?? 'Leader Duty';
    }
  }

  String _formatStudentsOrRole(TeachingShift shift) {
    if (shift.category == ShiftCategory.teaching) {
      return shift.studentNames.join(', ');
    } else {
      // For leader shifts, show category badge
      return _getCategoryLabel(shift.category);
    }
  }

  String? _formatLeaderRole(String? role) {
    if (role == null) return null;
    final roleMap = {
      'admin': 'Administration',
      'coordination': 'Coordination',
      'meeting': 'Meeting',
      'training': 'Staff Training',
      'planning': 'Curriculum Planning',
      'outreach': 'Community Outreach',
    };
    return roleMap[role] ?? role;
  }

  String _getCategoryLabel(ShiftCategory category) {
    switch (category) {
      case ShiftCategory.teaching:
        return 'Teaching';
      case ShiftCategory.leadership:
        return 'Leadership';
      case ShiftCategory.meeting:
        return 'Meeting';
      case ShiftCategory.training:
        return 'Training';
    }
  }

  @override
  DataGridRowAdapter buildRow(DataGridRow row) {
    return DataGridRowAdapter(
      cells: row.getCells().map<Widget>((cell) {
        if (cell.columnName == 'checkbox') {
          return Container(
            alignment: Alignment.center,
            padding: const EdgeInsets.all(16),
            child: Checkbox(
              value: cell.value as bool,
              onChanged: (bool? value) {
                final shift = _getShiftFromRow(row);
                if (shift != null) {
                  onSelectionChanged(shift.id, value ?? false);
                }
              },
            ),
          );
        } else if (cell.columnName == 'shiftName') {
          final shift = _getShiftFromRow(row);
          final isRecurring = shift != null &&
              ((shift.recurrenceSeriesId != null &&
                      shift.recurrenceSeriesId!.trim().isNotEmpty) ||
                  shift.recurrence != RecurrencePattern.none ||
                  shift.enhancedRecurrence.type != EnhancedRecurrenceType.none);

          return Container(
            alignment: Alignment.centerLeft,
            padding: const EdgeInsets.all(16),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SelectableText(
                        cell.value.toString(),
                        style: GoogleFonts.inter(
                          color: const Color(0xff374151),
                          fontWeight: FontWeight.w600,
                        ),
                        maxLines: 1,
                      ),
                      if (shift?.createdByName.trim().isNotEmpty == true)
                        SelectableText(
                          '${AppLocalizations.of(context)!.createdBy}: ${shift!.createdByName.trim()}',
                          style: GoogleFonts.inter(
                            color: const Color(0xff64748B),
                            fontSize: 10,
                          ),
                          maxLines: 1,
                        ),
                    ],
                  ),
                ),
                if (isRecurring) ...[
                  const SizedBox(width: 8),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: const Color(0xff7C3AED).withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(
                        color: const Color(0xff7C3AED).withValues(alpha: 0.3),
                      ),
                    ),
                    child: Text(
                      AppLocalizations.of(context)!.series,
                      style: GoogleFonts.inter(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: const Color(0xff7C3AED),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          );
        } else if (cell.columnName == 'status') {
          return _buildStatusChip(cell.value.toString());
        } else if (cell.columnName == 'payment') {
          return Container(
            alignment: Alignment.centerRight,
            padding: const EdgeInsets.all(16),
            child: SelectableText(
              '\$${(cell.value as double).toStringAsFixed(2)}',
              style: GoogleFonts.inter(
                fontWeight: FontWeight.w600,
                color: const Color(0xff059669),
              ),
            ),
          );
        } else if (cell.columnName == 'actions') {
          return _buildActionButtons(cell.value as TeachingShift);
        } else {
          return Container(
            alignment: Alignment.centerLeft,
            padding: const EdgeInsets.all(16),
            child: SelectableText(
              cell.value.toString(),
              style: GoogleFonts.inter(
                color: const Color(0xff374151),
              ),
              maxLines: 1,
            ),
          );
        }
      }).toList(),
    );
  }

  Widget _buildStatusChip(String status) {
    Color color;
    Color backgroundColor;

    switch (status.toLowerCase()) {
      case 'scheduled':
        color = const Color(0xff0386FF);
        backgroundColor = const Color(0xff0386FF).withOpacity(0.1);
        break;
      case 'active':
        color = const Color(0xff10B981);
        backgroundColor = const Color(0xff10B981).withOpacity(0.1);
        break;
      case 'completed':
        color = const Color(0xff6B7280);
        backgroundColor = const Color(0xff6B7280).withOpacity(0.1);
        break;
      case 'missed':
        color = const Color(0xffEF4444);
        backgroundColor = const Color(0xffEF4444).withOpacity(0.1);
        break;
      case 'cancelled':
        color = const Color(0xffF59E0B);
        backgroundColor = const Color(0xffF59E0B).withOpacity(0.1);
        break;
      default:
        color = const Color(0xff6B7280);
        backgroundColor = const Color(0xff6B7280).withOpacity(0.1);
    }

    return Container(
      alignment: Alignment.center,
      padding: const EdgeInsets.all(16),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        decoration: BoxDecoration(
          color: backgroundColor,
          borderRadius: BorderRadius.circular(20),
        ),
        child: SelectableText(
          status.toUpperCase(),
          style: GoogleFonts.inter(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: color,
          ),
        ),
      ),
    );
  }

  Widget _buildActionButtons(TeachingShift shift) {
    // Hide action buttons in selection mode
    if (isSelectionMode) {
      return Container(
        alignment: Alignment.center,
        padding: const EdgeInsets.all(16),
        child: Text(
          AppLocalizations.of(context)!.selectItems,
          style: GoogleFonts.inter(
            fontSize: 12,
            color: const Color(0xff6B7280),
          ),
        ),
      );
    }

    return Container(
      alignment: Alignment.center,
      padding: const EdgeInsets.all(16),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            onPressed: () => onViewDetails(shift),
            icon: const Icon(Icons.visibility, size: 20),
            color: const Color(0xff0386FF),
            tooltip: AppLocalizations.of(context)!.shiftViewDetails,
          ),
          // Only show edit and delete buttons for admins
          if (isAdmin) ...[
            const SizedBox(width: 8),
            if (shift.status == ShiftStatus.scheduled) ...[
              IconButton(
                onPressed: () => onEditShift(shift),
                icon: const Icon(Icons.edit, size: 20),
                color: const Color(0xffF59E0B),
                tooltip: AppLocalizations.of(context)!.editShift,
              ),
              const SizedBox(width: 8),
            ],
            IconButton(
              onPressed: () => onDeleteShift(shift),
              icon: const Icon(Icons.delete, size: 20),
              color: const Color(0xffEF4444),
              tooltip: AppLocalizations.of(context)!.deleteShift,
            ),
          ],
        ],
      ),
    );
  }

  TeachingShift? _getShiftFromRow(DataGridRow row) {
    // Get the shift from the actions cell which contains the TeachingShift object
    final actionsCell = row.getCells().firstWhere(
          (cell) => cell.columnName == 'actions',
          orElse: () => const DataGridCell<TeachingShift>(
              columnName: 'actions', value: null),
        );
    return actionsCell.value as TeachingShift?;
  }
}

class _TeacherSearchDialog extends StatefulWidget {
  final List<Employee> teachers;
  final Function(String) onTeacherSelected;
  final String? currentlySelected;

  const _TeacherSearchDialog({
    required this.teachers,
    required this.onTeacherSelected,
    this.currentlySelected,
  });

  @override
  State<_TeacherSearchDialog> createState() => _TeacherSearchDialogState();
}

class _TeacherSearchDialogState extends State<_TeacherSearchDialog> {
  final TextEditingController _searchController = TextEditingController();
  List<Employee> _filteredTeachers = [];

  @override
  void initState() {
    super.initState();
    _filteredTeachers = widget.teachers;
    _searchController.addListener(_filterTeachers);
  }

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  void _filterTeachers() {
    setState(() {
      _filteredTeachers = widget.teachers
          .where((teacher) => AppSearch.matches(
                query: _searchController.text,
                names: [
                  '${teacher.firstName} ${teacher.lastName}',
                  '${teacher.lastName} ${teacher.firstName}',
                ],
                emails: [teacher.email],
                phones: [
                  teacher.mobilePhone,
                  '${teacher.countryCode}${teacher.mobilePhone}',
                ],
                ids: [
                  teacher.documentId,
                  teacher.studentCode,
                  teacher.kioskCode,
                ],
              ))
          .toList();
    });
  }

  @override
  Widget build(BuildContext context) {
    return Dialog(
      backgroundColor: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Container(
        width: 400,
        height: 500,
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Header
            Row(
              children: [
                const Icon(
                  Icons.search,
                  color: Color(0xff0386FF),
                  size: 24,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    AppLocalizations.of(context)!.searchTeachers,
                    style: GoogleFonts.inter(
                      fontSize: 20,
                      fontWeight: FontWeight.w600,
                      color: const Color(0xff111827),
                    ),
                  ),
                ),
                IconButton(
                  onPressed: () => Navigator.pop(context),
                  icon: const Icon(Icons.close, color: Color(0xff6B7280)),
                ),
              ],
            ),
            const SizedBox(height: 20),

            // Search field
            Container(
              decoration: BoxDecoration(
                border: Border.all(color: const Color(0xffE2E8F0)),
                borderRadius: BorderRadius.circular(8),
              ),
              child: TextField(
                controller: _searchController,
                style: GoogleFonts.inter(fontSize: 14),
                decoration: InputDecoration(
                  hintText: AppLocalizations.of(context)!.searchByNameOrEmail,
                  hintStyle: GoogleFonts.inter(
                    fontSize: 14,
                    color: const Color(0xff9CA3AF),
                  ),
                  prefixIcon: const Icon(
                    Icons.search,
                    color: Color(0xff6B7280),
                    size: 20,
                  ),
                  border: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 16,
                    vertical: 12,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 16),

            // Results count
            Text(
              '${_filteredTeachers.length} teachers found',
              style: GoogleFonts.inter(
                fontSize: 13,
                color: const Color(0xff6B7280),
              ),
            ),
            const SizedBox(height: 12),

            // Teachers list
            Expanded(
              child: _filteredTeachers.isEmpty
                  ? Center(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(
                            Icons.person_search,
                            size: 48,
                            color: Colors.grey[400],
                          ),
                          const SizedBox(height: 16),
                          Text(
                            AppLocalizations.of(context)!.noTeachersFound,
                            style: GoogleFonts.inter(
                              fontSize: 16,
                              color: const Color(0xff6B7280),
                            ),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            AppLocalizations.of(context)!
                                .formTryAdjustingSearch,
                            style: GoogleFonts.inter(
                              fontSize: 14,
                              color: const Color(0xff9CA3AF),
                            ),
                          ),
                        ],
                      ),
                    )
                  : ListView.builder(
                      itemCount: _filteredTeachers.length,
                      itemBuilder: (context, index) {
                        final teacher = _filteredTeachers[index];
                        final isSelected =
                            teacher.email == widget.currentlySelected;

                        return Container(
                          margin: const EdgeInsets.only(bottom: 8),
                          decoration: BoxDecoration(
                            color: isSelected
                                ? const Color(0xff0386FF).withOpacity(0.1)
                                : Colors.transparent,
                            border: Border.all(
                              color: isSelected
                                  ? const Color(0xff0386FF)
                                  : const Color(0xffE2E8F0),
                            ),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Material(
                            color: Colors.transparent,
                            child: InkWell(
                              onTap: () {
                                widget.onTeacherSelected(teacher.email);
                                Navigator.pop(context);
                              },
                              borderRadius: BorderRadius.circular(8),
                              child: Padding(
                                padding: const EdgeInsets.all(12),
                                child: Row(
                                  children: [
                                    CircleAvatar(
                                      radius: 20,
                                      backgroundColor: const Color(0xff0386FF),
                                      child: Text(
                                        '${teacher.firstName[0]}${teacher.lastName[0]}',
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontWeight: FontWeight.w600,
                                          fontSize: 14,
                                        ),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            '${teacher.firstName} ${teacher.lastName}',
                                            style: GoogleFonts.inter(
                                              fontSize: 14,
                                              fontWeight: FontWeight.w600,
                                              color: const Color(0xff111827),
                                            ),
                                          ),
                                          const SizedBox(height: 2),
                                          Text(
                                            teacher.email,
                                            style: GoogleFonts.inter(
                                              fontSize: 12,
                                              color: const Color(0xff6B7280),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    if (isSelected)
                                      const Icon(
                                        Icons.check_circle,
                                        color: Color(0xff0386FF),
                                        size: 20,
                                      ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),

            // Clear selection button
            if (widget.currentlySelected != null) ...[
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                child: TextButton.icon(
                  onPressed: () {
                    widget.onTeacherSelected(''); // Clear selection
                    Navigator.pop(context);
                  },
                  icon: const Icon(Icons.clear, size: 18),
                  label: Text(
                    AppLocalizations.of(context)!.clearSelection,
                    style: GoogleFonts.inter(fontWeight: FontWeight.w600),
                  ),
                  style: TextButton.styleFrom(
                    foregroundColor: Colors.red,
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
