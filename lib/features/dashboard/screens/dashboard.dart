// ignore_for_file: library_private_types_in_public_api
import 'dart:async';

import 'admin_home_entry.dart';
import '../../chat/screens/chat_page.dart';
import '../../forms/screens/form_screen.dart';
import '../../forms/screens/admin_all_submissions_screen.dart';
import '../../shift_management/screens/job_scheduling.dart';
import '../../time_clock/screens/time_clock_screen.dart';
import '../../time_clock/screens/admin_timesheet_review.dart';
import 'package:flutter/material.dart';

import 'package:google_fonts/google_fonts.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart' hide Type;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter/foundation.dart';
import '../../../core/services/user_role_service.dart';
import '../../../core/services/student_credentials_service.dart';
import '../../../core/services/public_site_cms_service.dart';
import '../../../core/constants/app_constants.dart';
import '../../../core/utils/app_logger.dart';
import '../../../core/widgets/role_switcher.dart';
import '../../user_management/screens/admin_users_entry.dart';
import '../../forms/screens/form_builder.dart';
import '../../forms/screens/forms_list_screen.dart';
import '../../settings/screens/test_role_system.dart';
import '../../settings/screens/firestore_debug_screen.dart';
import '../../tasks/screens/admin_tasks_entry.dart';
import '../../shift_management/screens/admin_shifts_web_frame.dart';
import '../../shift_management/screens/available_shifts_screen.dart';
import '../../shift_management/screens/shift_management_screen.dart';
import '../../shift_management/screens/teacher_shift_screen.dart';
import '../../website_management/public_site_cms/public_site_cms_screen.dart';
import '../../../core/web_cutover/admin_pane.dart';
import '../../../core/web_cutover/admin_web_cutover.dart';
import '../../../core/web_cutover/admin_web_page_entry.dart';
import '../../../core/web_cutover/admin_web_page_frame.dart';
import '../../../core/web_cutover/embedded_page_cover.dart';
import '../../zoom/screens/admin_zoom_entry.dart';
import '../../notifications/screens/send_notification_screen.dart';
import '../../enrollment_management/screens/admin_student_applicants_web_frame.dart';
import '../../enrollment_management/screens/enrollment_management_screen.dart';
import '../../teacher_applications/screens/admin_teacher_applicants_entry.dart';
import '../../settings/screens/admin_settings_screen.dart';
import '../../audit/screens/admin_audit_entry.dart';
import '../../audit/screens/decision_history_screen.dart';
import '../../no_show/screens/no_show_alerts_screen.dart';
import '../../audit/screens/teacher_audit_screen.dart';
import '../../audit/screens/teacher_audit_detail_screen.dart';
import '../../audit/screens/test_audit_generation.dart';
import '../../forms/screens/teacher_forms_screen.dart';
import 'teacher_job_board_screen.dart';
import 'teacher_job_board_web_frame.dart';
import '../../website/screens/landing_page.dart';
import 'role_based_dashboard.dart';
import '../../profile/services/profile_picture_service.dart';
import '../../profile/screens/teacher_profile_screen.dart';
import '../../settings/screens/mobile_settings_screen.dart';
import '../../student/screens/student_progress_screen.dart';
import '../../student/screens/admin_student_attendance_screen.dart';
import '../../recordings/screens/class_recordings_screen.dart';
import '../../surah_podcast/screens/surah_podcast_screen.dart';
import '../../quran_reader/screens/quran_reader_screen.dart';
import '../../curriculum/screens/curriculum_books_screen.dart';
import '../../finance/screens/admin_finance_summary_screen.dart';
import '../../finance/screens/admin_finance_web_frame.dart';
import '../../parent/screens/parent_invoices_screen.dart';
import '../../parent/screens/payment_history_screen.dart';
import '../../quiz/screens/admin_quiz_review_screen.dart';
import '../../quiz/screens/bayanah_admin_screen.dart';
import '../../quiz/screens/admin_quiz_competition_screen.dart';
import '../../shift_management/screens/mobile_classes_access_screen.dart';
import '../../quiz/screens/quiz_home_screen.dart';

import '../widgets/custom_sidebar.dart';
import '../services/sidebar_service.dart';
import '../config/sidebar_config.dart';
import '../utils/sidebar_localization.dart';
import '../widgets/command_palette.dart';
import 'package:flutter/services.dart';

import '../constants/dashboard_constants.dart';
import '../../../core/services/notification_service.dart';
import '../../audit/services/teacher_audit_service.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:alluwalacademyadmin/core/utils/post_sign_out.dart';

/// Main Dashboard widget that serves as the app's primary navigation interface
class DashboardPage extends StatefulWidget {
  final ValueChanged<String>? onRoleChanged;
  final String? activeRole;

  /// Shows one screen at a time with no menu or top bar, as asked by the
  /// Next.js admin console around this app (see admin_pane.dart).
  final bool pane;

  const DashboardPage({
    super.key,
    this.onRoleChanged,
    this.activeRole,
    this.pane = false,
  });

  @override
  State<DashboardPage> createState() => _DashboardPageState();
}

class _DashboardPageState extends State<DashboardPage> {
  // State variables
  bool _isHovered = false;
  bool _isSideMenuCollapsed = false;
  int _selectedIndex = 0;
  String? _userRole;
  Map<String, dynamic>? _userData;
  int _refreshTrigger = 0;
  String? _profilePicUrl; // Profile picture URL
  Set<int> _badgeScreenIndices = {};

  // Cache for lazy screen construction.
  // Only screens that were visited are stored here, which avoids building all screens up-front.
  final Map<int, Widget> _lazyScreensCache = <int, Widget>{};

  /// Adult students manage their own tuition and so get the Finance screens
  /// (invoices/payments) that are otherwise parent-only.
  bool get _isAdultStudent => _userData?['is_adult_student'] == true;

  String get _currentUserId =>
      UserRoleService.getCurrentUserId() ??
      FirebaseAuth.instance.currentUser?.uid ??
      '';

  // GlobalKey for accessing Scaffold state
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();

  Future<void> _showCommandPalette() async {
    final allowedIndexes = _allowedScreenIndexes(_userRole);
    final structure = SidebarConfig.getStructureForRole(_userRole,
        isAdultStudent: _isAdultStudent);

    final items = <CommandPaletteItem>[];
    for (final section in structure) {
      for (final item in section.items) {
        if (!allowedIndexes.contains(item.screenIndex)) continue;
        items.add(
          CommandPaletteItem(
            title: SidebarLocalization.translate(context, item.label),
            icon: item.icon,
            screenIndex: item.screenIndex,
          ),
        );
      }
    }

    if (!mounted || items.isEmpty) return;

    await showDialog(
      context: context,
      barrierDismissible: true,
      builder: (context) {
        return CommandPalette(
          items: items,
          onSelected: (item) {
            Navigator.of(context).pop();
            _onItemTapped(item.screenIndex);
          },
        );
      },
    );
  }

  @override
  void initState() {
    super.initState();
    shellDrawerOpen.value = false;
    _loadUserData();
    _loadSidebarState();
    _checkAuditNotifications();
    if (widget.pane) {
      // No screen until the console names one, so the admin home (which the
      // console shows itself) is not loaded a second time here.
      _selectedIndex = _noScreen;
      _shellMessages = adminShellMessages.listen(_onShellMessage);
    }
    if (!kIsWeb) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        NotificationService().processPendingNavigation();
      });
    }
  }

  static const int _noScreen = -1;
  StreamSubscription<Object?>? _shellMessages;

  /// The screen on top that the console asked for, by its token.
  String? _shellRouteToken;

  void _onShellMessage(Object? raw) {
    final command = AdminPaneCommand.parse(raw);
    if (command == null || !mounted) return;
    final index = command.screenIndex;
    // Coming back to the screen that is already here keeps what was open on it.
    if (index != null &&
        index == _selectedIndex &&
        index != 22 && // Submit Form always opens fresh.
        _shellRouteToken == null) {
      return;
    }
    Navigator.of(context).popUntil((route) => route.isFirst);
    switch (command.type) {
      case AdminPaneCommandType.show:
        if (index != null && (index != _selectedIndex || index == 22)) {
          _onItemTapped(index);
        }
      case AdminPaneCommandType.openTeacherAudit:
        _openForShell(AdminAuditEntry(
          pushed: true,
          initialTeacherId: command.teacherId,
          initialYearMonth: command.yearMonth,
        ), command.token);
      case AdminPaneCommandType.openProfile:
        _openForShell(const TeacherProfileScreen(), command.token);
      case AdminPaneCommandType.openSettings:
        _openForShell(const MobileSettingsScreen(), command.token);
    }
  }

  /// Opens [screen] over the pane and tells the console when it is left.
  void _openForShell(Widget screen, String token) {
    _shellRouteToken = token;
    Navigator.of(context)
        .push(MaterialPageRoute(builder: (_) => screen))
        .then((_) {
      if (_shellRouteToken == token) _shellRouteToken = null;
      tellAdminShell('closed', token: token);
    });
  }

  @override
  void dispose() {
    _shellMessages?.cancel();
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant DashboardPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final oldRole = oldWidget.activeRole?.trim().toLowerCase();
    final nextRole = widget.activeRole?.trim().toLowerCase();
    if (oldRole != nextRole) {
      _loadUserData();
    }
  }

  Future<void> _loadUserData() async {
    try {
      final widgetRole = widget.activeRole?.trim().toLowerCase();
      final role = (widgetRole != null && widgetRole.isNotEmpty)
          ? widgetRole
          : await UserRoleService.getCurrentUserRole();
      final data = await UserRoleService.getCurrentUserData();
      final profilePicUrl = await ProfilePictureService.getProfilePictureUrl();
      AppLogger.debug(
          'Dashboard: Loading user data - Role: $role, ProfilePicUrl: ${profilePicUrl ?? "null"}');
      if (mounted) {
        final prevRole = _userRole;
        final allowedIndexes = _allowedScreenIndexes(
          role,
          isAdultStudent: data?['is_adult_student'] == true,
        );
        final nextSelectedIndex = widget.pane ||
                allowedIndexes.contains(_selectedIndex)
            ? _selectedIndex
            : _defaultScreenIndexForRole(role);
        setState(() {
          _userRole = role;
          _userData = data;
          _profilePicUrl = profilePicUrl;
          _selectedIndex = nextSelectedIndex;

          // Role changes can alter allowed screens => reset lazy cache.
          if (prevRole != role) {
            _lazyScreensCache.clear();
          }
        });
        // Only now can a screen be opened: the role decides which are allowed.
        if (widget.pane && prevRole == null) tellAdminShell('ready');
      }
    } catch (e) {
      AppLogger.error('Error loading user data: $e');
      print('Error loading user data: $e');
    }
  }

  /// Refresh profile picture after returning from profile/settings
  Future<void> _refreshProfilePicture() async {
    final profilePicUrl = await ProfilePictureService.getProfilePictureUrl();
    if (mounted) {
      setState(() {
        _profilePicUrl = profilePicUrl;
      });
    }
  }

  Future<void> _loadSidebarState() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final isCollapsed = prefs.getBool('sidebar_collapsed') ?? false;
      if (mounted) {
        setState(() {
          _isSideMenuCollapsed = isCollapsed;
        });
      }
    } catch (e) {
      print('Error loading sidebar state: $e');
    }
  }

  void _handleRoleChange(String newRole) {
    final normalizedRole = newRole.trim().toLowerCase();
    final shouldUseRoleBasedShell =
        normalizedRole == 'parent' || normalizedRole == 'student';

    if (shouldUseRoleBasedShell && widget.onRoleChanged != null) {
      widget.onRoleChanged!(newRole);
      return;
    }

    _loadUserData();
    if (mounted) {
      setState(() {
        _selectedIndex = 0;
        _refreshTrigger++;
      });
    }

    // Keep parent shell in sync even when remaining inside DashboardPage.
    widget.onRoleChanged?.call(newRole);
  }

  Future<void> _checkAuditNotifications() async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) return;
      final count =
          await TeacherAuditService.getUnreadAuditNotificationCount(user.uid);
      if (mounted) {
        setState(() {
          _badgeScreenIndices = count > 0 ? {20} : {};
        });
      }
    } catch (e) {
      // Non-critical — don't block dashboard load
      AppLogger.debug('Error checking audit notifications: $e');
    }
  }

  Future<void> _saveSidebarState() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setBool('sidebar_collapsed', _isSideMenuCollapsed);
    } catch (e) {
      print('Error saving sidebar state: $e');
    }
  }

  Widget _buildScreenForIndex(int index) {
    // IMPORTANT: This factory avoids building every screen up-front.
    // Only the requested index is created.
    switch (index) {
      case 0:
        // Web admins named by settings/admin_home_web_cutover get the Next.js
        // admin home in this content area; every other role and native app
        // keeps AdminDashboard.
        return AdminHomeEntry(
          refreshTrigger: _refreshTrigger,
          onNavigate: _onItemTapped,
        );
      case 1:
        return const AdminUsersEntry();
      case 2:
        // Legacy CMS screen removed. Redirect to the unified Public Site CMS
        // so stale navigation state doesn't land on a 404.
        return _publicSiteCmsEntry();
      case 3:
        // On web the shift schedule is the Next.js screen embedded in this
        // dashboard's content area — the Flutter sidebar and top bar stay.
        // The native app keeps the Flutter screen.
        if (kIsWeb) {
          return const AdminShiftsWebFrame();
        }
        return const ShiftManagementScreen();
      case 4:
        return const TeacherShiftScreen();
      case 5:
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.chat,
          webPath: '/admin/chat/',
          flutterScreen: (_) => const ChatPage(),
        );
      case 6:
        return const TimeClockScreen();
      case 7:
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.timesheetReview,
          webPath: '/admin/timesheets/',
          flutterScreen: (_) => const AdminTimesheetReview(),
        );
      case 8:
        return const FormScreen();
      case 9:
        // Form Responses was merged into All Submissions, which now carries
        // the decision, admin note and teacher notification for each form.
        return AdminAllSubmissionsScreen(key: ValueKey(_refreshTrigger));
      case 10:
        return const AdminFormsBuilderEntry(); // Allows selecting and editing forms
      case 11:
        return const AdminTasksEntry();
      case 12:
        // Web admins named by settings/admin_zoom_web_cutover get the Next.js
        // Classes page in this content area; teachers, students and native
        // apps keep ZoomScreen.
        return const AdminZoomEntry();
      case 13:
        return const TestRoleSystemScreen();
      case 14:
        return const FirestoreDebugScreen();
      case 15:
        // Web admins named by settings/admin_send_notification_web_cutover get
        // the Next.js page in this content area; everyone else keeps Flutter.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.sendNotification,
          webPath: '/admin/notifications/',
          flutterScreen: (_) => const SendNotificationScreen(),
        );
      case 16:
        // On web the student applicants screen is the Next.js screen embedded
        // in this dashboard's content area — the Flutter sidebar and top bar
        // stay. The native app keeps the Flutter screen.
        if (kIsWeb) {
          return const AdminStudentApplicantsWebFrame();
        }
        return const EnrollmentManagementScreen();
      case 17:
        // Web admins named by settings/admin_teacher_applicants_web_cutover get
        // the Next.js screen in this content area; everyone else keeps Flutter.
        return const AdminTeacherApplicantsEntry();
      case 18:
        // "Manage teachers" stays the Flutter screen, opened full screen from
        // the Next.js page as the Flutter screen pushed it.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.settings,
          webPath: '/admin/settings/',
          flutterScreen: (_) => const AdminSettingsScreen(),
          webScreens: {
            'mobileClassesAccess': (_, __) => const MobileClassesAccessScreen(),
          },
        );
      case 19:
        // Web admins named by settings/admin_audit_web_cutover get the Next.js
        // page in this content area; everyone else keeps Flutter.
        return const AdminAuditEntry();
      case 20:
        return const TeacherAuditDetailScreen();
      case 21:
        return const TestAuditGenerationScreen();
      case 22:
        return TeacherFormsScreen(key: ValueKey(_refreshTrigger));
      case 23:
        // On web the job board is the Next.js screen embedded in this content
        // area, so teachers rank concrete slots instead of typing times into a
        // box. The native app keeps the Flutter screen.
        if (kIsWeb) {
          return const TeacherJobBoardWebFrame();
        }
        return const TeacherJobBoardScreen();
      case 24:
        return AdminAllSubmissionsEntry(key: ValueKey(_refreshTrigger));
      case 25:
        // Students reach Progress; only switched-on web admins get Next.js.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.studentProgress,
          webPath: '/admin/student-progress/',
          flutterScreen: (_) => const StudentProgressScreen(),
        );
      case 26:
        // Every role reaches Recordings; only switched-on web admins get the
        // Next.js page.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.classRecordings,
          webPath: '/admin/recordings/',
          flutterScreen: (_) => const ClassRecordingsScreen(),
        );
      case 27:
        // Admins, teachers and students reach Surah Podcasts; only
        // switched-on web admins get the Next.js page.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.surahPodcasts,
          webPath: '/admin/surah-podcasts/',
          flutterScreen: (_) => const SurahPodcastScreen(),
        );
      case 28:
        return _publicSiteCmsEntry();
      case 30:
        // Every role reaches Curriculum Books; only switched-on web admins
        // get the Next.js page.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.curriculumBooks,
          webPath: '/admin/curriculum-books/',
          flutterScreen: (_) => const CurriculumBooksScreen(),
        );
      case 31:
        // On web Finance is the Next.js area embedded in this dashboard's
        // content area. The native app shows a read-only summary.
        if (kIsWeb) {
          return const AdminFinanceWebFrame();
        }
        return const AdminFinanceSummaryScreen();
      case 39:
        return const QuranReaderScreen();
      case 29:
        // Adult-student invoices: their invoices are keyed by parent_id == own uid.
        return ParentInvoicesScreen(parentId: _currentUserId);
      case 32:
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.noShowAlerts,
          webPath: '/admin/no-show-alerts/',
          flutterScreen: (_) => const NoShowAlertsScreen(),
        );
      case 33:
        // Adult-student payment history.
        return PaymentHistoryScreen(parentId: _currentUserId);
      case 34:
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.studentAttendance,
          webPath: '/admin/student-attendance/',
          flutterScreen: (_) => const AdminStudentAttendanceScreen(),
        );
      case 35:
        // Teacher reviewers reach this index too and keep Flutter. The
        // competition screen stays Flutter, opened full screen from the page.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.quizReview,
          webPath: '/admin/quiz-review/',
          flutterScreen: (_) => const AdminQuizReviewScreen(),
          webScreens: {
            'quizCompetition': (_, __) => const AdminQuizCompetitionScreen(),
          },
        );
      case 36:
        return const QuizHomeScreen();
      case 37:
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.decisionHistory,
          webPath: '/admin/decision-history/',
          flutterScreen: (_) => const DecisionHistoryScreen(),
        );
      case 38:
        // An event opens full screen (as BayanahEventScreen did), showing the
        // Next.js event page.
        return AdminWebPageEntry(
          cutoverDocId: AdminWebCutover.bayanah,
          webPath: '/admin/bayanah/',
          flutterScreen: (_) => const BayanahAdminScreen(),
          webScreens: {
            'bayanahEvent': (_, params) => Scaffold(
                  body: AdminWebPageFrame(
                    path: '/admin/bayanah/',
                    query: {
                      'view': 'event',
                      'eventId': params['eventId'] ?? '',
                    },
                  ),
                ),
          },
        );
      case 40:
        // Offered classes and leadership duties, for a leader to take.
        return const AvailableShiftsScreen();
      default:
        return const SizedBox.shrink();
    }
  }

  /// Public Site CMS (cases 2 and 28). Web admins named by
  /// settings/admin_public_site_cms_web_cutover get the Next.js page; everyone
  /// else, including the Circles item that shares index 28, keeps Flutter.
  Widget _publicSiteCmsEntry() => AdminWebPageEntry(
        cutoverDocId: AdminWebCutover.publicSiteCms,
        webPath: '/admin/public-site-cms/',
        flutterScreen: (_) => const PublicSiteCmsScreen(),
      );

  Widget _getLazyScreen(int index) {
    final existing = _lazyScreensCache[index];
    if (existing != null) return existing;
    final built = _buildScreenForIndex(index);
    _lazyScreensCache[index] = built;
    return built;
  }

  Widget _buildLazyIndexedStack() {
    // Ensure the selected screen exists in cache.
    _getLazyScreen(_selectedIndex);

    return Stack(
      fit: StackFit.expand,
      children: _lazyScreensCache.entries.map((entry) {
        final isSelected = entry.key == _selectedIndex;
        return TickerMode(
          enabled: isSelected,
          child: Offstage(
            offstage: !isSelected,
            child: entry.value,
          ),
        );
      }).toList(),
    );
  }

  Set<int> _allowedScreenIndexes(String? role, {bool? isAdultStudent}) {
    final sections = SidebarConfig.getStructureForRole(
      role,
      isAdultStudent: isAdultStudent ?? _isAdultStudent,
    );
    return sections
        .expand((section) => section.items)
        .map((item) => item.screenIndex)
        .toSet();
  }

  int _defaultScreenIndexForRole(String? role) {
    final allowed = _allowedScreenIndexes(role);
    if (allowed.contains(0)) return 0;
    if (allowed.isEmpty) return 0;
    final sorted = allowed.toList()..sort();
    return sorted.first;
  }

  /// Updates the selected index when a navigation item is tapped
  void _onItemTapped(int index) {
    if (mounted) {
      final allowedIndexes = _allowedScreenIndexes(_userRole);
      if (!allowedIndexes.contains(index)) {
        _showErrorSnackBar(
            'This section is not available for your current role.');
        return;
      }
      setState(() {
        _selectedIndex = index;
        // Trigger refresh for screens that need fresh data when navigated to
        if (index == 9 || index == 22 || index == 24) {
          _refreshTrigger++;
          // Refresh-trigger changes need new widget instances.
          _lazyScreensCache.clear();
        }
        // Clear audit badge when opening My Report
        if (index == 20) {
          _badgeScreenIndices = {};
        }
      });
    }
  }

  /// Shows sign out confirmation dialog
  void _showSignOutConfirmation() {
    showDialog(
      context: context,
      builder: (BuildContext context) {
        return AlertDialog(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
          title: Row(
            children: [
              const Icon(
                Icons.logout,
                color: Color(0xff0386FF),
                size: 24,
              ),
              const SizedBox(width: 12),
              Text(
                AppLocalizations.of(context)!.settingsSignOut,
                style: GoogleFonts.inter(
                  fontSize: 20,
                  fontWeight: FontWeight.w600,
                  color: const Color(0xff111827),
                ),
              ),
            ],
          ),
          content: Text(
            AppLocalizations.of(context)!.areYouSureYouWantTo,
            style: GoogleFonts.inter(
              fontSize: 16,
              color: const Color(0xff6B7280),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              style: TextButton.styleFrom(
                foregroundColor: const Color(0xff6B7280),
              ),
              child: Text(
                AppLocalizations.of(context)!.commonCancel,
                style: GoogleFonts.inter(
                  fontSize: 16,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ),
            ElevatedButton(
              onPressed: () {
                Navigator.of(context).pop(); // Close dialog
                _handleSignOut(); // Perform sign out
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xff0386FF),
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
              child: Text(
                AppLocalizations.of(context)!.settingsSignOut,
                style: GoogleFonts.inter(
                  fontSize: 16,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  /// Handles user sign out
  Future<void> _handleSignOut() async {
    try {
      // Clear user role cache
      UserRoleService.clearCache();

      // Navigate immediately to prevent further stream access
      if (mounted) {
        // Navigate to root and remove all previous routes BEFORE signing out
        // This closes all dashboard screens and their streams
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (context) => const LandingPage()),
          (route) => false,
        );
      }

      // Wait for navigation to complete and streams to close
      await Future.delayed(const Duration(milliseconds: 100));

      // Now sign out from Firebase Auth
      PublicSiteCmsService.invalidatePublicCmsFirestoreBroadcastCaches();
      await FirebaseAuth.instance.signOut();

      // On web, leave the Flutter app entirely. Flutter is mounted under /app/
      // and its landing page is a stale copy of the public Next site, so
      // staying here looks like being dumped on the wrong website. No-op on
      // mobile, where the in-app landing page is the real one.
      await leaveToPublicSite();

      print('Sign out completed successfully');
    } catch (e) {
      print('Sign out error: $e');
      // Even if there's an error, ensure we're on the landing page
      if (mounted) {
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (context) => const LandingPage()),
          (route) => false,
        );
      }
    }
  }

  /// Shows change password dialog
  void _showChangePasswordDialog() {
    final currentPasswordController = TextEditingController();
    final newPasswordController = TextEditingController();
    final confirmPasswordController = TextEditingController();
    final formKey = GlobalKey<FormState>();
    bool isChangingPassword = false;
    bool obscureCurrentPassword = true;
    bool obscureNewPassword = true;
    bool obscureConfirmPassword = true;

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (BuildContext context) {
        return StatefulBuilder(
          builder: (context, setState) {
            return AlertDialog(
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
                      Icons.lock,
                      color: Color(0xff0386FF),
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(
                    AppLocalizations.of(context)!.changePassword,
                    style: GoogleFonts.inter(
                      fontSize: 20,
                      fontWeight: FontWeight.w600,
                      color: const Color(0xff111827),
                    ),
                  ),
                ],
              ),
              content: SizedBox(
                width: 400,
                child: Form(
                  key: formKey,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalizations.of(context)!
                            .pleaseEnterYourCurrentPasswordAnd,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          color: const Color(0xff6B7280),
                        ),
                      ),
                      const SizedBox(height: 24),

                      // Current Password
                      Text(
                        AppLocalizations.of(context)!.currentPassword,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                          color: const Color(0xff374151),
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: currentPasswordController,
                        obscureText: obscureCurrentPassword,
                        validator: (value) {
                          if (value == null || value.isEmpty) {
                            return 'Please enter your current password';
                          }
                          return null;
                        },
                        decoration: InputDecoration(
                          hintText: AppLocalizations.of(context)!
                              .enterCurrentPassword,
                          suffixIcon: IconButton(
                            icon: Icon(
                              obscureCurrentPassword
                                  ? Icons.visibility
                                  : Icons.visibility_off,
                              color: const Color(0xff6B7280),
                            ),
                            onPressed: () {
                              setState(() {
                                obscureCurrentPassword =
                                    !obscureCurrentPassword;
                              });
                            },
                          ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide: const BorderSide(
                                color: Color(0xff0386FF), width: 2),
                          ),
                          filled: true,
                          fillColor: const Color(0xffF9FAFB),
                        ),
                        style: GoogleFonts.inter(fontSize: 16),
                      ),
                      const SizedBox(height: 16),

                      // New Password
                      Text(
                        AppLocalizations.of(context)!.newPassword,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                          color: const Color(0xff374151),
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: newPasswordController,
                        obscureText: obscureNewPassword,
                        validator: (value) {
                          if (value == null || value.isEmpty) {
                            return 'Please enter a new password';
                          }
                          if (value.length < 6) {
                            return 'Password must be at least 6 characters';
                          }
                          return null;
                        },
                        decoration: InputDecoration(
                          hintText:
                              AppLocalizations.of(context)!.enterNewPassword,
                          suffixIcon: IconButton(
                            icon: Icon(
                              obscureNewPassword
                                  ? Icons.visibility
                                  : Icons.visibility_off,
                              color: const Color(0xff6B7280),
                            ),
                            onPressed: () {
                              setState(() {
                                obscureNewPassword = !obscureNewPassword;
                              });
                            },
                          ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide: const BorderSide(
                                color: Color(0xff0386FF), width: 2),
                          ),
                          filled: true,
                          fillColor: const Color(0xffF9FAFB),
                        ),
                        style: GoogleFonts.inter(fontSize: 16),
                      ),
                      const SizedBox(height: 16),

                      // Confirm Password
                      Text(
                        AppLocalizations.of(context)!.confirmNewPassword,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                          color: const Color(0xff374151),
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: confirmPasswordController,
                        obscureText: obscureConfirmPassword,
                        validator: (value) {
                          if (value == null || value.isEmpty) {
                            return 'Please confirm your new password';
                          }
                          if (value != newPasswordController.text) {
                            return 'Passwords do not match';
                          }
                          return null;
                        },
                        decoration: InputDecoration(
                          hintText:
                              AppLocalizations.of(context)!.confirmNewPassword,
                          suffixIcon: IconButton(
                            icon: Icon(
                              obscureConfirmPassword
                                  ? Icons.visibility
                                  : Icons.visibility_off,
                              color: const Color(0xff6B7280),
                            ),
                            onPressed: () {
                              setState(() {
                                obscureConfirmPassword =
                                    !obscureConfirmPassword;
                              });
                            },
                          ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide: const BorderSide(
                                color: Color(0xff0386FF), width: 2),
                          ),
                          filled: true,
                          fillColor: const Color(0xffF9FAFB),
                        ),
                        style: GoogleFonts.inter(fontSize: 16),
                      ),
                      const SizedBox(height: 16),

                      // Password requirements
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xff0386FF).withOpacity(0.1),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: const Color(0xff0386FF).withOpacity(0.2),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              AppLocalizations.of(context)!
                                  .passwordRequirements,
                              style: GoogleFonts.inter(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: const Color(0xff0386FF),
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              AppLocalizations.of(context)!
                                  .atLeast6CharactersLongN,
                              style: GoogleFonts.inter(
                                fontSize: 11,
                                color: const Color(0xff374151),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: isChangingPassword
                      ? null
                      : () {
                          Navigator.of(context).pop();
                          currentPasswordController.dispose();
                          newPasswordController.dispose();
                          confirmPasswordController.dispose();
                        },
                  style: TextButton.styleFrom(
                    foregroundColor: const Color(0xff6B7280),
                  ),
                  child: Text(
                    AppLocalizations.of(context)!.commonCancel,
                    style: GoogleFonts.inter(
                      fontSize: 16,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
                ElevatedButton(
                  onPressed: isChangingPassword
                      ? null
                      : () async {
                          if (formKey.currentState!.validate()) {
                            setState(() {
                              isChangingPassword = true;
                            });

                            final success = await _changePassword(
                              currentPasswordController.text,
                              newPasswordController.text,
                            );

                            if (success) {
                              if (mounted) {
                                Navigator.of(context).pop();
                                currentPasswordController.dispose();
                                newPasswordController.dispose();
                                confirmPasswordController.dispose();

                                // Show success message
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(
                                    content: Row(
                                      children: [
                                        const Icon(Icons.check_circle,
                                            color: Colors.white),
                                        const SizedBox(width: 8),
                                        Text(
                                          AppLocalizations.of(context)!
                                              .passwordChangedSuccessfully,
                                          style: GoogleFonts.inter(
                                            fontSize: 14,
                                            fontWeight: FontWeight.w500,
                                            color: Colors.white,
                                          ),
                                        ),
                                      ],
                                    ),
                                    backgroundColor: const Color(0xff10B981),
                                    behavior: SnackBarBehavior.floating,
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(8),
                                    ),
                                    duration: const Duration(seconds: 4),
                                  ),
                                );
                              }
                            } else {
                              setState(() {
                                isChangingPassword = false;
                              });
                            }
                          }
                        },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xff0386FF),
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                  child: isChangingPassword
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            valueColor:
                                AlwaysStoppedAnimation<Color>(Colors.white),
                          ),
                        )
                      : Text(
                          AppLocalizations.of(context)!.changePassword,
                          style: GoogleFonts.inter(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                ),
              ],
            );
          },
        );
      },
    );
  }

  /// Changes the user's password
  Future<bool> _changePassword(
      String currentPassword, String newPassword) async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || user.email == null) {
        _showErrorSnackBar('Authentication error. Please log in again.');
        return false;
      }

      // Re-authenticate user with current password
      final credential = EmailAuthProvider.credential(
        email: user.email!,
        password: currentPassword,
      );

      await user.reauthenticateWithCredential(credential);

      // Update password in Firebase Auth
      await user.updatePassword(newPassword);

      // Students: keep the copy admins and the student's guardians see in
      // step. It is stored server-side, never on the user document.
      try {
        final userDoc = await FirebaseFirestore.instance
            .collection('users')
            .doc(user.uid)
            .get();
        final userData = userDoc.data();
        final userType = userData?['user_type'] ?? userData?['role'] ?? '';
        if (userType.toString().toLowerCase() == 'student') {
          await StudentCredentialsService.recordOwnPassword(newPassword);
        }
      } catch (firestoreError) {
        // Log but don't fail - the password was already changed in Auth
        AppLogger.warning(
            'Failed to record the new student password: $firestoreError');
      }

      return true;
    } on FirebaseAuthException catch (e) {
      String errorMessage;
      switch (e.code) {
        case 'wrong-password':
        case 'invalid-credential':
          errorMessage = 'Current password is incorrect.';
          break;
        case 'weak-password':
          errorMessage = 'The new password is too weak.';
          break;
        case 'requires-recent-login':
          errorMessage =
              'Please log out and log in again before changing your password.';
          break;
        default:
          errorMessage = 'Failed to change password: ${e.message}';
      }
      _showErrorSnackBar(errorMessage);
      return false;
    } catch (e) {
      _showErrorSnackBar('An unexpected error occurred. Please try again.');
      return false;
    }
  }

  /// Shows delete account confirmation dialog
  void _showDeleteAccountDialog() {
    final passwordController = TextEditingController();
    final formKey = GlobalKey<FormState>();
    bool isDeleting = false;
    bool obscurePassword = true;

    showDialog(
      context: context,
      builder: (BuildContext context) {
        return StatefulBuilder(
          builder: (context, setState) {
            return AlertDialog(
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(16),
              ),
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
                      size: 20,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Text(
                    AppLocalizations.of(context)!.deleteAccount,
                    style: GoogleFonts.inter(
                      fontSize: 20,
                      fontWeight: FontWeight.w600,
                      color: const Color(0xff111827),
                    ),
                  ),
                ],
              ),
              content: SizedBox(
                width: 400,
                child: Form(
                  key: formKey,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        AppLocalizations.of(context)!
                            .confirmDeleteAccountMessage,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          color: const Color(0xff6B7280),
                        ),
                      ),
                      const SizedBox(height: 24),
                      Text(
                        AppLocalizations.of(context)!.confirmPassword,
                        style: GoogleFonts.inter(
                          fontSize: 14,
                          fontWeight: FontWeight.w500,
                          color: const Color(0xff374151),
                        ),
                      ),
                      const SizedBox(height: 8),
                      TextFormField(
                        controller: passwordController,
                        obscureText: obscurePassword,
                        validator: (value) {
                          if (value == null || value.isEmpty) {
                            return 'Please enter your password';
                          }
                          return null;
                        },
                        decoration: InputDecoration(
                          hintText:
                              AppLocalizations.of(context)!.loginEnterPassword,
                          suffixIcon: IconButton(
                            icon: Icon(
                              obscurePassword
                                  ? Icons.visibility
                                  : Icons.visibility_off,
                              color: const Color(0xff6B7280),
                            ),
                            onPressed: () {
                              setState(() {
                                obscurePassword = !obscurePassword;
                              });
                            },
                          ),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Color(0xffD1D5DB)),
                          ),
                          focusedBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(8),
                            borderSide:
                                const BorderSide(color: Colors.red, width: 2),
                          ),
                          filled: true,
                          fillColor: const Color(0xffF9FAFB),
                        ),
                        style: GoogleFonts.inter(fontSize: 16),
                      ),
                    ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  onPressed: isDeleting
                      ? null
                      : () {
                          Navigator.of(context).pop();
                          passwordController.dispose();
                        },
                  style: TextButton.styleFrom(
                    foregroundColor: const Color(0xff6B7280),
                  ),
                  child: Text(
                    AppLocalizations.of(context)!.commonCancel,
                    style: GoogleFonts.inter(
                      fontSize: 16,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
                ElevatedButton(
                  onPressed: isDeleting
                      ? null
                      : () async {
                          if (formKey.currentState!.validate()) {
                            setState(() {
                              isDeleting = true;
                            });

                            final success = await _deleteAccount(
                              passwordController.text,
                            );

                            if (!success && mounted) {
                              setState(() {
                                isDeleting = false;
                              });
                            }
                          }
                        },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.red,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                  ),
                  child: isDeleting
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            valueColor:
                                AlwaysStoppedAnimation<Color>(Colors.white),
                          ),
                        )
                      : Text(
                          AppLocalizations.of(context)!.deleteAccount,
                          style: GoogleFonts.inter(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                ),
              ],
            );
          },
        );
      },
    );
  }

  /// Deletes the user account
  Future<bool> _deleteAccount(String password) async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || user.email == null) {
        _showErrorSnackBar('Authentication error. Please log in again.');
        return false;
      }

      // Re-authenticate user
      final credential = EmailAuthProvider.credential(
        email: user.email!,
        password: password,
      );

      await user.reauthenticateWithCredential(credential);

      // Delete user
      await user.delete();

      // Navigate to landing page
      if (mounted) {
        Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (context) => const LandingPage()),
          (route) => false,
        );
      }

      return true;
    } on FirebaseAuthException catch (e) {
      String errorMessage;
      switch (e.code) {
        case 'wrong-password':
        case 'invalid-credential':
          errorMessage = 'Incorrect password.';
          break;
        case 'requires-recent-login':
          errorMessage = 'Please log out and log in again.';
          break;
        default:
          errorMessage = 'Failed to delete account: ${e.message}';
      }
      _showErrorSnackBar(errorMessage);
      return false;
    } catch (e) {
      _showErrorSnackBar('An unexpected error occurred.');
      return false;
    }
  }

  /// Shows error snackbar
  void _showErrorSnackBar(String message) {
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Row(
            children: [
              const Icon(Icons.error_outline, color: Colors.white),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  message,
                  style: GoogleFonts.inter(
                    fontSize: 14,
                    fontWeight: FontWeight.w500,
                    color: Colors.white,
                  ),
                ),
              ),
            ],
          ),
          backgroundColor: Colors.red,
          behavior: SnackBarBehavior.floating,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(8),
          ),
          duration: const Duration(seconds: 5),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.pane) {
      return Scaffold(
        backgroundColor: Colors.grey.shade100,
        body: ScrollNotificationObserver(
          child: SelectionArea(child: _buildLazyIndexedStack()),
        ),
      );
    }
    final isMobile = MediaQuery.of(context).size.width < 800;
    // Widening the window removes an open drawer without reporting it closed.
    if (!isMobile) shellDrawerOpen.value = false;

    return Shortcuts(
      shortcuts: <ShortcutActivator, Intent>{
        // Key combos for command palette.
        const SingleActivator(LogicalKeyboardKey.keyK, control: true):
            _OpenCommandPaletteIntent(),
        const SingleActivator(LogicalKeyboardKey.keyK, meta: true):
            _OpenCommandPaletteIntent(),
      },
      child: Actions(
        actions: <Type, Action<Intent>>{
          _OpenCommandPaletteIntent: CallbackAction<_OpenCommandPaletteIntent>(
            onInvoke: (intent) {
              _showCommandPalette();
              return;
            },
          ),
        },
        child: Scaffold(
          key: _scaffoldKey, // Attach the key here
          backgroundColor: Colors.grey.shade100,
          appBar: _buildAppBar(isMobile: isMobile),
          drawer: isMobile ? _buildMobileDrawer() : null,
          onDrawerChanged: (open) => shellDrawerOpen.value = open,
          body: _buildBody(),
        ),
      ),
    );
  }

  /// Builds the main body of the dashboard
  Widget _buildBody() {
    final isMobile = MediaQuery.of(context).size.width < 800;

    // On mobile, hide sidebar completely
    if (isMobile) {
      return ScrollNotificationObserver(
        child: SelectionArea(child: _buildLazyIndexedStack()),
      );
    }

    // On desktop, show sidebar
    return Row(
      children: [
        _buildSideMenu(),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              _buildBreadcrumbBar(),
              const SizedBox(height: 8),
              Expanded(
                child: ScrollNotificationObserver(
                  child: SelectionArea(child: _buildLazyIndexedStack()),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildBreadcrumbBar() {
    final structure = SidebarConfig.getStructureForRole(_userRole,
        isAdultStudent: _isAdultStudent);
    String? sectionLabel;
    String? itemLabel;

    for (final section in structure) {
      for (final item in section.items) {
        if (item.screenIndex == _selectedIndex) {
          sectionLabel = SidebarLocalization.translate(context, section.title);
          itemLabel = SidebarLocalization.translate(context, item.label);
          break;
        }
      }
      if (sectionLabel != null) break;
    }

    if (sectionLabel == null || itemLabel == null)
      return const SizedBox.shrink();

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      child: Text(
        '$sectionLabel / $itemLabel',
        style: GoogleFonts.inter(
          fontSize: 12,
          fontWeight: FontWeight.w600,
          color: const Color(0xFF6B7280),
          letterSpacing: -0.1,
        ),
        overflow: TextOverflow.ellipsis,
        maxLines: 1,
      ),
    );
  }

  /// Builds the app bar with logo, search, and user profile
  AppBar _buildAppBar({required bool isMobile}) {
    return AppBar(
      backgroundColor: Colors.white,
      leading: isMobile
          ? IconButton(
              icon: const Icon(Icons.menu, color: Color(0xFF111827)),
              onPressed: () {
                // Use GlobalKey to access Scaffold state directly
                _scaffoldKey.currentState?.openDrawer();
              },
              tooltip: 'Menu',
            )
          : null,
      title: Padding(
        padding: EdgeInsets.symmetric(
            horizontal: isMobile ? 8.0 : 16.0), // Reduced padding on mobile
        child: Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: <Widget>[
            if (!isMobile) _buildLogoAndSearch(),
            if (isMobile)
              Expanded(
                child: Text(
                  'Alluwal Education Hub',
                  style: GoogleFonts.inter(
                    fontSize: 14, // Smaller font to fit full text
                    fontWeight: FontWeight.w600,
                    color: const Color(0xFF111827),
                  ),
                ),
              ),
            _buildActions(isMobile: isMobile),
          ],
        ),
      ),
    );
  }

  /// Builds the logo section of the app bar
  Widget _buildLogoAndSearch() {
    return _buildAnimatedLogo();
  }

  /// Builds the animated logo with hover effect
  Widget _buildAnimatedLogo() {
    return GestureDetector(
      onTap: () => print('Logo clicked'),
      child: MouseRegion(
        onEnter: (_) {
          if (mounted) setState(() => _isHovered = true);
        },
        onExit: (_) {
          if (mounted) setState(() => _isHovered = false);
        },
        child: AnimatedContainer(
          duration: DashboardConstants.hoverAnimationDuration,
          child: Image.asset(
            'assets/logo_navigation_bar.PNG',
            height: _isHovered
                ? DashboardConstants.logoHoverHeight
                : DashboardConstants.logoNormalHeight,
          ),
        ),
      ),
    );
  }

  /// Builds the actions section of the app bar (notifications and profile)
  Row _buildActions({required bool isMobile}) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        // Role switcher for dual-role users - show as icon on mobile with smaller size
        if (isMobile)
          IconButton(
            icon: const Icon(Icons.swap_horiz,
                color: Color(0xFF111827), size: 20), // Smaller icon
            onPressed: () => _showRolePickerDialog(),
            tooltip: 'Switch Role',
            padding: EdgeInsets.zero, // Remove padding to save space
            constraints: const BoxConstraints(), // Remove default constraints
          )
        else
          RoleSwitcher(
            onRoleChanged: _handleRoleChange,
            padding: const EdgeInsets.symmetric(horizontal: 8),
          ),
        if (!isMobile) ...[
          const SizedBox(width: 16),
          _buildNotificationIcon(),
          const SizedBox(width: 20),
        ],
        if (isMobile) ...[
          const SizedBox(width: 4), // Minimal spacing on mobile
        ],
        _buildUserProfile(),
      ],
    );
  }

  /// Builds the user profile section
  Widget _buildUserProfile() {
    return PopupMenuButton<String>(
      onSelected: (value) {
        if (value == 'profile') {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (context) => const TeacherProfileScreen(),
            ),
          ).then((_) {
            _refreshProfilePicture();
          });
        } else if (value == 'settings') {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (context) => const MobileSettingsScreen(),
            ),
          ).then((_) {
            _refreshProfilePicture();
          });
        } else if (value == 'logout') {
          _showSignOutConfirmation();
        } else if (value == 'change_password') {
          _showChangePasswordDialog();
        } else if (value == 'delete_account') {
          _showDeleteAccountDialog();
        }
      },
      itemBuilder: (BuildContext context) {
        return [
          PopupMenuItem<String>(
            value: 'profile',
            child: Row(
              children: [
                const Icon(Icons.person, color: Color(0xff0386FF)),
                const SizedBox(width: 8),
                Text(
                  'Profile',
                  style: openSansHebrewTextStyle.copyWith(
                    color: const Color(0xff374151),
                  ),
                ),
              ],
            ),
          ),
          PopupMenuItem<String>(
            value: 'settings',
            child: Row(
              children: [
                const Icon(Icons.settings, color: Color(0xff0386FF)),
                const SizedBox(width: 8),
                Text(
                  'Settings',
                  style: openSansHebrewTextStyle.copyWith(
                    color: const Color(0xff374151),
                  ),
                ),
              ],
            ),
          ),
          const PopupMenuDivider(),
          PopupMenuItem<String>(
            value: 'change_password',
            child: Row(
              children: [
                const Icon(Icons.lock, color: Color(0xff0386FF)),
                const SizedBox(width: 8),
                Text(
                  AppLocalizations.of(context)!.changePassword,
                  style: openSansHebrewTextStyle.copyWith(
                    color: const Color(0xff374151),
                  ),
                ),
              ],
            ),
          ),
          PopupMenuItem<String>(
            value: 'delete_account',
            child: Row(
              children: [
                const Icon(Icons.delete_forever, color: Colors.red),
                const SizedBox(width: 8),
                Text(
                  AppLocalizations.of(context)!.deleteAccount,
                  style: openSansHebrewTextStyle.copyWith(
                    color: Colors.red,
                  ),
                ),
              ],
            ),
          ),
          const PopupMenuDivider(),
          PopupMenuItem<String>(
            value: 'logout',
            child: Row(
              children: [
                const Icon(Icons.logout, color: Colors.red),
                const SizedBox(width: 8),
                Text(
                  AppLocalizations.of(context)!.settingsSignOut,
                  style: openSansHebrewTextStyle.copyWith(color: Colors.red),
                ),
              ],
            ),
          ),
        ];
      },
      child: Builder(
        builder: (context) {
          final isMobile = MediaQuery.of(context).size.width < 800;
          return Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              // FIX: On mobile, show only avatar. On desktop, show name + role
              if (!isMobile) ...[
                Flexible(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        _getUserName(),
                        style: openSansHebrewTextStyle.copyWith(
                          color: Colors.blueAccent,
                          fontSize: 13, // Smaller font
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (_userRole != null)
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: _getRoleColor(),
                            borderRadius: BorderRadius.circular(4),
                          ),
                          child: Text(
                            _userRole!.toUpperCase(),
                            style: openSansHebrewTextStyle.copyWith(
                              fontSize: 9,
                              fontWeight: FontWeight.w600,
                              color: Colors.white,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                const SizedBox(width: 8), // Reduced spacing
              ],
              _buildAppBarAvatar(isMobile: isMobile),
              if (!isMobile)
                const Icon(Icons.arrow_drop_down,
                    color: Colors.blueAccent, size: 18),
            ],
          );
        },
      ),
    );
  }

  /// Get user initials for avatar
  String _getInitials() {
    if (_userData != null) {
      final firstName = _userData!['first_name'] ?? '';
      final lastName = _userData!['last_name'] ?? '';
      if (firstName.isNotEmpty && lastName.isNotEmpty) {
        return '${firstName[0]}${lastName[0]}'.toUpperCase();
      }
    }
    return 'U'; // Default fallback
  }

  /// App bar avatar: profile picture when available, otherwise initials (from ProfilePictureService)
  Widget _buildAppBarAvatar({required bool isMobile}) {
    final radius = isMobile ? 14.0 : 18.0;
    final size = radius * 2;
    final fontSize = isMobile ? 10.0 : 12.0;
    final initials = Text(
      _getInitials(),
      style: openSansHebrewTextStyle.copyWith(
        color: Colors.white,
        fontSize: fontSize,
      ),
    );

    // Debug: Log profile picture status
    if (_profilePicUrl != null) {
      AppLogger.debug('Dashboard: Displaying profile picture: $_profilePicUrl');
    } else {
      AppLogger.debug(
          'Dashboard: No profile picture URL, showing initials: ${_getInitials()}');
    }

    return Container(
      width: size,
      height: size,
      decoration: const BoxDecoration(
        shape: BoxShape.circle,
        color: Colors.teal,
      ),
      child: ClipOval(
        child: _profilePicUrl != null && _profilePicUrl!.isNotEmpty
            ? Image.network(
                _profilePicUrl!,
                fit: BoxFit.cover,
                width: size,
                height: size,
                errorBuilder: (context, error, stackTrace) {
                  // statusCode: 0 often means CORS (web) or network; we show initials as fallback
                  if (kDebugMode) {
                    AppLogger.debug(
                        'Dashboard: Profile image could not be loaded (showing initials): $error');
                  }
                  return Center(child: initials);
                },
                loadingBuilder: (context, child, loadingProgress) {
                  if (loadingProgress == null) return child;
                  return Center(
                    child: SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        valueColor:
                            const AlwaysStoppedAnimation<Color>(Colors.white),
                      ),
                    ),
                  );
                },
              )
            : Center(child: initials),
      ),
    );
  }

  /// Get user's full name
  String _getUserName() {
    if (_userData != null) {
      final firstName = _userData!['first_name'] ?? '';
      final lastName = _userData!['last_name'] ?? '';
      if (firstName.isNotEmpty || lastName.isNotEmpty) {
        return '$firstName $lastName'.trim();
      }
    }
    return 'User';
  }

  /// Get role-specific color
  Color _getRoleColor() {
    switch (_userRole?.toLowerCase()) {
      case 'admin':
        return Colors.red;
      case 'teacher':
        return Colors.blue;
      case 'student':
        return Colors.green;
      case 'parent':
        return Colors.orange;
      default:
        return Colors.grey;
    }
  }

  /// Builds the notification icon with badge
  Stack _buildNotificationIcon() {
    return Stack(
      children: <Widget>[
        const Icon(Icons.notifications, color: Colors.grey),
        Positioned(
          right: 0,
          child: _buildNotificationBadge(),
        ),
      ],
    );
  }

  /// Builds the notification badge with count
  Widget _buildNotificationBadge() {
    return Container(
      padding: const EdgeInsets.all(1),
      decoration: BoxDecoration(
        color: Colors.red,
        borderRadius: BorderRadius.circular(6),
      ),
      constraints: const BoxConstraints(
        minWidth: 12,
        minHeight: 12,
      ),
      child: Text(
        '1',
        style:
            openSansHebrewTextStyle.copyWith(fontSize: 10, color: Colors.white),
        textAlign: TextAlign.center,
      ),
    );
  }

  /// Builds the side navigation menu
  Widget _buildSideMenu() {
    return CustomSidebar(
      selectedIndex: _selectedIndex,
      onItemSelected: _onItemTapped,
      isCollapsed: _isSideMenuCollapsed,
      onToggleCollapse: () {
        setState(() {
          _isSideMenuCollapsed = !_isSideMenuCollapsed;
        });
        _saveSidebarState();
      },
      userRole: _userRole,
      isAdultStudent: _isAdultStudent,
      badgeScreenIndices: _badgeScreenIndices,
    );
  }

  /// Builds mobile drawer with navigation items
  Widget _buildMobileDrawer() {
    return Drawer(
      child: SafeArea(
        child: Column(
          children: [
            // Header
            Container(
              padding: const EdgeInsets.all(20),
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  colors: [Color(0xff1E40AF), Color(0xff3B82F6)],
                ),
              ),
              child: Row(
                children: [
                  // Show profile picture in drawer if available
                  _profilePicUrl != null
                      ? CircleAvatar(
                          radius: 30,
                          backgroundImage: NetworkImage(_profilePicUrl!),
                          onBackgroundImageError: (exception, stackTrace) {
                            // Fallback to icon if image fails
                          },
                        )
                      : CircleAvatar(
                          radius: 30,
                          backgroundColor: Colors.white.withOpacity(0.2),
                          child: const Icon(Icons.person,
                              color: Colors.white, size: 30),
                        ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _userData?['first_name'] ?? 'User',
                          style: GoogleFonts.inter(
                            color: Colors.white,
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        Text(
                          _userRole ?? 'Role',
                          style: GoogleFonts.inter(
                            color: Colors.white70,
                            fontSize: 14,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            // Navigation items
            Expanded(
              child: FutureBuilder<List<dynamic>>(
                future: _getMobileDrawerItems(),
                builder: (context, snapshot) {
                  if (snapshot.connectionState == ConnectionState.waiting) {
                    return const Center(child: CircularProgressIndicator());
                  }

                  final items = snapshot.data ?? [];
                  return ListView.builder(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    itemCount: items.length,
                    itemBuilder: (context, index) {
                      final item = items[index];
                      final isSelected = item['screenIndex'] == _selectedIndex;
                      return ListTile(
                        leading: Icon(
                          item['icon'],
                          color: isSelected
                              ? Color(item['colorValue'] ?? 0xff0386FF)
                              : Colors.grey[600],
                        ),
                        title: Text(
                          item['label'],
                          style: GoogleFonts.inter(
                            fontWeight: isSelected
                                ? FontWeight.w600
                                : FontWeight.normal,
                            color: isSelected
                                ? Color(item['colorValue'] ?? 0xff0386FF)
                                : Colors.black87,
                          ),
                        ),
                        selected: isSelected,
                        selectedTileColor: Colors.blue.shade50,
                        onTap: () {
                          Navigator.pop(context);
                          _onItemTapped(item['screenIndex']);
                        },
                      );
                    },
                  );
                },
              ),
            ),
            // Role switcher button
            Padding(
              padding: const EdgeInsets.all(16),
              child: SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: () {
                    Navigator.pop(context);
                    _showRolePickerDialog();
                  },
                  icon: const Icon(Icons.swap_horiz),
                  label: const Text('Switch Role'),
                  style: OutlinedButton.styleFrom(
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Gets mobile drawer items from sidebar structure
  Future<List<Map<String, dynamic>>> _getMobileDrawerItems() async {
    final sidebarService = SidebarService();
    final sections = await sidebarService.loadSidebar(
      _userRole,
      isAdultStudent: _isAdultStudent,
    );

    final List<Map<String, dynamic>> items = [];
    for (var section in sections) {
      for (var item in section.items) {
        items.add({
          'label': item.label,
          'icon': item.icon,
          'screenIndex': item.screenIndex,
          'colorValue': item.colorValue ?? 0xff0386FF,
        });
      }
    }
    return items;
  }

  /// Shows role picker dialog for mobile
  void _showRolePickerDialog() async {
    final roles = await UserRoleService.getAvailableRoles();
    final currentRole = await UserRoleService.getCurrentUserRole();

    if (roles.length <= 1) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No other roles available')),
      );
      return;
    }

    if (!mounted) return;

    showDialog(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Switch Role'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: roles.map((role) {
            final isCurrent = role.toLowerCase() == currentRole?.toLowerCase();
            return ListTile(
              leading: Icon(
                isCurrent ? Icons.check_circle : Icons.circle_outlined,
                color: isCurrent ? Colors.blue : Colors.grey,
              ),
              title: Text(role),
              onTap: isCurrent
                  ? null
                  : () async {
                      Navigator.pop(context);
                      await UserRoleService.switchActiveRole(role);
                      if (!mounted) return;
                      _handleRoleChange(role);
                    },
            );
          }).toList(),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
        ],
      ),
    );
  }
}

class _OpenCommandPaletteIntent extends Intent {
  const _OpenCommandPaletteIntent();
}
