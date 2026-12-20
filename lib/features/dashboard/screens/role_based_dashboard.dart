import 'dart:async';
import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:alluwalacademyadmin/core/services/user_role_service.dart';
import 'package:alluwalacademyadmin/features/dashboard/screens/dashboard.dart';
import '../../parent/screens/parent_dashboard_layout.dart';
import 'package:alluwalacademyadmin/features/dashboard/screens/mobile_dashboard_screen.dart';
import 'package:alluwalacademyadmin/core/services/web_app_stability_service.dart';

import 'package:alluwalacademyadmin/core/utils/app_logger.dart';
import 'package:alluwalacademyadmin/l10n/app_localizations.dart';
import 'package:alluwalacademyadmin/core/utils/post_sign_out.dart';
import 'package:alluwalacademyadmin/core/services/teacher_web_cutover.dart';
import 'package:alluwalacademyadmin/core/services/join_link_service.dart';
import 'package:alluwalacademyadmin/core/services/parent_web_cutover.dart';
import 'package:alluwalacademyadmin/core/web_cutover/admin_pane.dart';
import 'package:alluwalacademyadmin/core/web_cutover/admin_web_cutover.dart';
import 'package:alluwalacademyadmin/core/utils/web_redirect_stub.dart'
    if (dart.library.html) 'package:alluwalacademyadmin/core/utils/web_redirect_web.dart';

/// Check if running on native mobile platform
bool get _isNativeMobile {
  if (kIsWeb) return false;
  return Platform.isAndroid || Platform.isIOS;
}

class RoleBasedDashboard extends StatefulWidget {
  const RoleBasedDashboard({super.key});

  @override
  State<RoleBasedDashboard> createState() => _RoleBasedDashboardState();
}

class _RoleBasedDashboardState extends State<RoleBasedDashboard>
    with WidgetsBindingObserver {
  String? userRole;
  Map<String, dynamic>? userData;
  bool isLoading = true;
  String? error;
  Timer? _presenceTimer;
  DateTime? _lastPresenceUpdate;
  String? _presenceUserId;
  Timer? _userDocPollTimer;
  Timer? _userDocTimeout;
  bool _userRoleResolved = false;
  bool _isPollingUserDocument = false;

  // Retry mechanism for loading user role
  int _roleLoadRetryCount = 0;
  static const int _maxRoleLoadRetries = 3;
  static const Duration _roleLoadRetryDelay = Duration(seconds: 2);

  static const Duration _presenceInterval = Duration(minutes: 1);
  static const Duration _presenceMinInterval = Duration(seconds: 20);
  static const Duration _userDocPollInterval = Duration(seconds: 1);
  static const Duration _userDocWaitTimeout = Duration(seconds: 30);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _startPresenceTracking();
    _startUserDocumentResolution();
  }

  @override
  void dispose() {
    _userDocPollTimer?.cancel();
    _userDocTimeout?.cancel();
    WidgetsBinding.instance.removeObserver(this);
    _stopPresenceTracking(setOffline: true);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _startPresenceTracking();
    } else if (state == AppLifecycleState.inactive ||
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.detached ||
        state == AppLifecycleState.hidden) {
      _stopPresenceTracking(setOffline: true);
    }
  }

  void _startPresenceTracking() {
    final userId = FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) return;

    _presenceUserId = userId;
    _presenceTimer?.cancel();
    _updatePresence(isOnline: true);
    _presenceTimer = Timer.periodic(
        _presenceInterval, (_) => _updatePresence(isOnline: true));
  }

  void _stopPresenceTracking({required bool setOffline}) {
    _presenceTimer?.cancel();
    _presenceTimer = null;
    if (setOffline) {
      _updatePresence(isOnline: false);
    }
  }

  Future<void> _updatePresence({required bool isOnline}) async {
    final userId = _presenceUserId ?? FirebaseAuth.instance.currentUser?.uid;
    if (userId == null) return;

    final now = DateTime.now();
    if (_lastPresenceUpdate != null &&
        now.difference(_lastPresenceUpdate!) < _presenceMinInterval) {
      return;
    }
    _lastPresenceUpdate = now;

    try {
      await FirebaseFirestore.instance.collection('users').doc(userId).update(
        {
          'is_online': isOnline,
          'last_seen': FieldValue.serverTimestamp(),
        },
      );
    } catch (e) {
      AppLogger.error('Presence update failed: $e');
      WebAppStabilityService.instance.noteFirestoreError(e);
    }
  }

  /// Polls for the user document instead of using a Firestore snapshot stream.
  ///
  /// On Flutter web, canceling a just-created Firestore listener can hit a
  /// cloud_firestore_web late-init bug. Polling avoids that listener lifecycle
  /// path while still handling the auth-vs-database race during startup.
  void _startUserDocumentResolution() {
    final User? currentUser = FirebaseAuth.instance.currentUser;
    if (currentUser == null) {
      if (mounted) {
        setState(() {
          userRole = null;
          userData = null;
          isLoading = false;
        });
      }
      return;
    }

    final String uid = currentUser.uid;
    UserRoleService.clearCache();
    _userRoleResolved = false;
    _isPollingUserDocument = false;
    _userDocPollTimer?.cancel();
    _userDocTimeout?.cancel();

    AppLogger.debug(
        '=== RoleBasedDashboard: polling for users/$uid during startup ===');

    _pollForUserDocument(uid);
    _userDocPollTimer = Timer.periodic(
      _userDocPollInterval,
      (_) => _pollForUserDocument(uid),
    );

    _userDocTimeout = Timer(_userDocWaitTimeout, () {
      if (!mounted || _userRoleResolved) return;
      _userRoleResolved = true;
      _userDocPollTimer?.cancel();
      _userDocPollTimer = null;
      AppLogger.debug(
          'RoleBasedDashboard: user doc not ready after ${_userDocWaitTimeout.inSeconds}s');
      setState(() {
        userRole = null;
        userData = null;
        isLoading = false;
      });
    });
  }

  Future<void> _pollForUserDocument(String uid) async {
    if (!mounted || _userRoleResolved || _isPollingUserDocument) return;

    final currentUser = FirebaseAuth.instance.currentUser;
    if (currentUser == null || currentUser.uid != uid) {
      _userDocPollTimer?.cancel();
      _userDocTimeout?.cancel();
      if (!mounted) return;
      setState(() {
        userRole = null;
        userData = null;
        isLoading = false;
      });
      return;
    }

    _isPollingUserDocument = true;
    try {
      final data = await UserRoleService.getCurrentUserData();
      if (!mounted || _userRoleResolved || data == null) return;

      final userType = (data['user_type'] as String?)?.trim().toLowerCase() ??
          (data['userType'] as String?)?.trim().toLowerCase();
      if (userType == null || userType.isEmpty) return;

      UserRoleService.setCachedUserDataForUid(uid, data);
      final activeRole = await UserRoleService.getCurrentUserRole();
      if (!mounted || _userRoleResolved) return;

      _userRoleResolved = true;
      _userDocPollTimer?.cancel();
      _userDocPollTimer = null;
      _userDocTimeout?.cancel();
      _userDocTimeout = null;

      setState(() {
        userRole = activeRole ?? userType;
        userData = data;
        isLoading = false;
        error = null;
      });
      AppLogger.debug('Role loaded via polling: $userRole');
    } catch (e) {
      if (!_userRoleResolved) {
        AppLogger.error('User document polling error: $e');
        WebAppStabilityService.instance.noteFirestoreError(e);
      }
    } finally {
      _isPollingUserDocument = false;
    }
  }

  /// One-shot load (used by role switcher). Initial dashboard load uses polling.
  Future<void> _loadUserRole({bool isRetry = false}) async {
    try {
      AppLogger.debug(
          '=== Loading User Role ${isRetry ? "(retry $_roleLoadRetryCount)" : ""} ===');
      AppLogger.debug(
          'Current user: ${FirebaseAuth.instance.currentUser?.uid}');
      AppLogger.debug(
          'Current user email: ${FirebaseAuth.instance.currentUser?.email}');

      // Clear cache before retry to ensure fresh data
      if (isRetry) {
        UserRoleService.clearCache();
      }

      final role = await UserRoleService.getCurrentUserRole();
      final data = await UserRoleService.getCurrentUserData();

      // If role is null and we haven't exceeded retry limit, try again
      if (role == null && _roleLoadRetryCount < _maxRoleLoadRetries) {
        _roleLoadRetryCount++;
        AppLogger.debug(
            'Role is null, scheduling retry $_roleLoadRetryCount of $_maxRoleLoadRetries');
        await Future.delayed(_roleLoadRetryDelay);
        if (mounted) {
          await _loadUserRole(isRetry: true);
        }
        return;
      }

      if (mounted) {
        setState(() {
          userRole = role;
          userData = data;
          isLoading = false;
        });
      }
    } catch (e) {
      AppLogger.error('Error loading user role: $e');

      // Retry on error if we haven't exceeded limit
      if (_roleLoadRetryCount < _maxRoleLoadRetries) {
        _roleLoadRetryCount++;
        AppLogger.debug(
            'Error occurred, scheduling retry $_roleLoadRetryCount of $_maxRoleLoadRetries');
        await Future.delayed(_roleLoadRetryDelay);
        if (mounted) {
          await _loadUserRole(isRetry: true);
        }
        return;
      }

      if (mounted) {
        setState(() {
          error = e.toString();
          isLoading = false;
        });
      }
    }
  }

  /// Reload user role when role switcher triggers a change
  void _onRoleChanged() {
    UserRoleService.clearCache();
    setState(() {
      isLoading = true;
      error = null;
    });
    _loadUserRole();
  }

  @override
  Widget build(BuildContext context) {
    if (isLoading) {
      return _buildLoadingScreen();
    }

    if (error != null) {
      return _buildErrorScreen();
    }

    if (userRole == null) {
      return _buildNoRoleScreen();
    }

    // Route to appropriate dashboard based on role AND platform
    AppLogger.debug(
        '=== RoleBasedDashboard routing for role: ${userRole!.toLowerCase()}, isNativeMobile: $_isNativeMobile ===');

    final normalizedRole = userRole!.toLowerCase();

    // On native mobile (iOS/Android), use MobileDashboardScreen with bottom navigation
    if (_isNativeMobile) {
      AppLogger.debug(
          '=== Native mobile detected - returning MobileDashboardScreen ===');
      return const MobileDashboardScreen();
    }

    // On web, route based on role
    switch (normalizedRole) {
      case 'admin':
      case 'super_admin':
        // Admins named by settings/admin_shell_web_cutover use the Next.js
        // console at /admin/. It opens this app again in a frame for the
        // screens that are still Flutter; there only the screen is drawn.
        if (isAdminPane) {
          return DashboardPage(
            key: ValueKey('pane_$normalizedRole'),
            activeRole: normalizedRole,
            pane: true,
          );
        }
        return _AdminDashboardOrWebRedirect(
          key: ValueKey('dashboard_$normalizedRole'),
          role: normalizedRole,
          onRoleChanged: _onRoleChanged,
        );
      case 'teacher':
        // Teachers are moving to the Next.js console at /teacher/, in stages:
        // settings/teacher_web_cutover names who goes now. Anyone not in scope
        // — and every native store app — stays on the Flutter dashboard below.
        AppLogger.debug('=== Teacher: checking web cutover ===');
        return _TeacherDashboardOrWebRedirect(
          key: const ValueKey('dashboard_teacher'),
          onRoleChanged: _onRoleChanged,
        );
      case 'student':
        // Students use the Next.js dashboard on the web. This switch is only
        // reached on web (native mobile returns MobileDashboardScreen above), so
        // send them to /student/ — same origin + same Firebase project means the
        // session carries over and they land signed in, no second login. The
        // native store apps stay on Flutter.
        AppLogger.debug('=== Student on web - redirecting to /student/ ===');
        return const _StudentWebRedirect();
      case 'parent':
        // Parents are moving to the Next.js area at /parent/, in stages:
        // settings/parent_web_cutover names who goes. Anyone not named — and
        // every native store app — stays on the Flutter parent dashboard.
        AppLogger.debug('=== Parent: checking web cutover ===');
        return _ParentDashboardOrWebRedirect(
          key: const ValueKey('dashboard_parent'),
          onRoleChanged: _onRoleChanged,
        );
      case 'circle_member':
        AppLogger.debug(
            '=== Returning MobileDashboardScreen for circle_member on web ===');
        return const MobileDashboardScreen();
      default:
        AppLogger.debug('=== Returning UnknownRoleScreen ===');
        return _buildUnknownRoleScreen();
    }
  }

  Widget _buildLoadingScreen() {
    return Scaffold(
      backgroundColor: const Color(0xffF8FAFC),
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              width: 120,
              height: 120,
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withOpacity(0.08),
                    blurRadius: 24,
                    offset: const Offset(0, 8),
                  ),
                ],
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(16),
                child: Image.asset(
                  'assets/Alluwal_Education_Hub_Logo.png',
                  width: 120,
                  height: 120,
                  fit: BoxFit.contain,
                ),
              ),
            ),
            const SizedBox(height: 24),
            const CircularProgressIndicator(
              valueColor: AlwaysStoppedAnimation<Color>(Color(0xff0386FF)),
            ),
            const SizedBox(height: 16),
            Text(
              AppLocalizations.of(context)!.loadingUserProfile,
              style: GoogleFonts.inter(
                fontSize: 16,
                color: const Color(0xff6B7280),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildErrorScreen() {
    return Scaffold(
      backgroundColor: const Color(0xffF8FAFC),
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(
              Icons.error_outline,
              color: Colors.red,
              size: 64,
            ),
            const SizedBox(height: 16),
            Text(
              AppLocalizations.of(context)!.errorLoadingProfile,
              style: GoogleFonts.inter(
                fontSize: 18,
                fontWeight: FontWeight.w600,
                color: const Color(0xff111827),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              AppLocalizations.of(context)!.pleaseTrySigningOutAndSigning,
              style: GoogleFonts.inter(
                fontSize: 14,
                color: const Color(0xff6B7280),
              ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () async {
                await FirebaseAuth.instance.signOut();
                if (context.mounted) {
                  await leaveToPublicSiteAfterSignOut(context);
                }
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xff0386FF),
                foregroundColor: Colors.white,
              ),
              child: Text(AppLocalizations.of(context)!.settingsSignOut),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildNoRoleScreen() {
    return Scaffold(
      backgroundColor: const Color(0xffF8FAFC),
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(
              Icons.person_off_outlined,
              color: Colors.orange,
              size: 64,
            ),
            const SizedBox(height: 16),
            Text(
              AppLocalizations.of(context)!.accountNotSetUp,
              style: GoogleFonts.inter(
                fontSize: 18,
                fontWeight: FontWeight.w600,
                color: const Color(0xff111827),
              ),
            ),
            const SizedBox(height: 8),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 32),
              child: Text(
                AppLocalizations.of(context)!.yourAccountHasNotBeenSet,
                style: GoogleFonts.inter(
                  fontSize: 14,
                  color: const Color(0xff6B7280),
                ),
                textAlign: TextAlign.center,
              ),
            ),
            const SizedBox(height: 24),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                // Retry button
                OutlinedButton.icon(
                  onPressed: () {
                    setState(() {
                      isLoading = true;
                      error = null;
                      _roleLoadRetryCount = 0;
                    });
                    _loadUserRole();
                  },
                  icon: const Icon(Icons.refresh),
                  label: Text(AppLocalizations.of(context)!.commonRetry),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xff0386FF),
                  ),
                ),
                const SizedBox(width: 12),
                // Sign out button
                ElevatedButton(
                  onPressed: () async {
                    UserRoleService.clearCache();
                    await FirebaseAuth.instance.signOut();
                    if (context.mounted) {
                      await leaveToPublicSiteAfterSignOut(context);
                    }
                  },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: const Color(0xff0386FF),
                    foregroundColor: Colors.white,
                  ),
                  child: Text(AppLocalizations.of(context)!.settingsSignOut),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildUnknownRoleScreen() {
    return Scaffold(
      backgroundColor: const Color(0xffF8FAFC),
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(
              Icons.help_outline,
              color: Colors.orange,
              size: 64,
            ),
            const SizedBox(height: 16),
            Text(
              AppLocalizations.of(context)!.unknownUserRole,
              style: GoogleFonts.inter(
                fontSize: 18,
                fontWeight: FontWeight.w600,
                color: const Color(0xff111827),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              AppLocalizations.of(context)!.roleUnknownMessage(
                userRole ?? AppLocalizations.of(context)!.commonUnknown,
              ),
              style: GoogleFonts.inter(
                fontSize: 14,
                color: const Color(0xff6B7280),
              ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: () async {
                await FirebaseAuth.instance.signOut();
                if (context.mounted) {
                  await leaveToPublicSiteAfterSignOut(context);
                }
              },
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xff0386FF),
                foregroundColor: Colors.white,
              ),
              child: Text(AppLocalizations.of(context)!.settingsSignOut),
            ),
          ],
        ),
      ),
    );
  }
}

// ⚠️ DEPRECATED - Teachers now use DashboardPage directly (with navigation)
// This class can be DELETED after verification
// Teachers get navigation/tabs through DashboardPage, which uses TeacherHomeScreen internally
class TeacherDashboard extends StatelessWidget {
  const TeacherDashboard({super.key});

  @override
  Widget build(BuildContext context) {
    // Use DashboardPage so teachers get full navigation
    return const DashboardPage(
      activeRole: 'teacher',
    );
  }
}

class StudentDashboard extends StatelessWidget {
  final String? userId;

  const StudentDashboard({super.key, this.userId});

  @override
  Widget build(BuildContext context) {
    AppLogger.debug('=== StudentDashboard.build() with userId: $userId ===');

    return const DashboardPage(
      activeRole: 'student',
    );
  }
}

class ParentDashboard extends StatelessWidget {
  final VoidCallback? onRoleChanged;
  const ParentDashboard({super.key, this.onRoleChanged});

  @override
  Widget build(BuildContext context) {
    return ParentDashboardLayout(onRoleChanged: onRoleChanged);
  }
}

/// Decides, once, whether this parent takes the Next.js parent area or the
/// Flutter parent dashboard. Shows the app's usual spinner while deciding, so
/// the wrong dashboard never flashes.
class _ParentDashboardOrWebRedirect extends StatefulWidget {
  const _ParentDashboardOrWebRedirect({super.key, required this.onRoleChanged});

  final VoidCallback onRoleChanged;

  @override
  State<_ParentDashboardOrWebRedirect> createState() =>
      _ParentDashboardOrWebRedirectState();
}

class _ParentDashboardOrWebRedirectState
    extends State<_ParentDashboardOrWebRedirect> {
  bool? _useWeb;

  @override
  void initState() {
    super.initState();
    _decide();
  }

  Future<void> _decide() async {
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';
    final useWeb = await ParentWebCutover.shouldUseWebArea(uid);
    if (!mounted) return;
    if (useWeb) {
      AppLogger.debug('=== Parent on web - redirecting to /parent/ ===');
      // A class link (?joinShift=) not yet opened by the app is carried over.
      redirectToParentWebApp(joinShiftId: JoinLinkService.consumePendingShiftId());
    }
    setState(() => _useWeb = useWeb);
  }

  @override
  Widget build(BuildContext context) {
    if (_useWeb == null || _useWeb == true) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    return ParentDashboard(onRoleChanged: widget.onRoleChanged);
  }
}

/// Bounces a signed-in web student to the Next.js dashboard at /student/.
/// Shown for a moment while the browser navigates away.
/// Decides, once, whether this teacher takes the Next.js console or the Flutter
/// dashboard. While it is deciding it shows the same spinner the app shows
/// anywhere else, so nobody sees a flash of the wrong dashboard.
class _TeacherDashboardOrWebRedirect extends StatefulWidget {
  const _TeacherDashboardOrWebRedirect({super.key, required this.onRoleChanged});

  final VoidCallback onRoleChanged;

  @override
  State<_TeacherDashboardOrWebRedirect> createState() =>
      _TeacherDashboardOrWebRedirectState();
}

class _TeacherDashboardOrWebRedirectState
    extends State<_TeacherDashboardOrWebRedirect> {
  bool? _useWeb;

  @override
  void initState() {
    super.initState();
    _decide();
  }

  Future<void> _decide() async {
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';

    // A teacher who is also an admin stays here. The admin dashboard has not
    // been ported, so sending them to /teacher/ would strand them: the console
    // there offers "Switch to Admin", that link goes to /admin/, /admin/
    // forwards to /app/, and /app/ would bounce them straight back — a teacher
    // with admin rights could never reach admin at all. Keeping them on the
    // Flutter dashboard also keeps the role switcher, which is how they move
    // between the two.
    final roles = await UserRoleService.getAvailableRoles();
    if (roles.contains('admin') || roles.contains('super_admin')) {
      AppLogger.debug('=== Teacher also has admin - staying on Flutter ===');
      if (!mounted) return;
      setState(() => _useWeb = false);
      return;
    }

    final useWeb = await TeacherWebCutover.shouldUseWebConsole(uid);
    if (!mounted) return;
    if (useWeb) {
      AppLogger.debug('=== Teacher on web - redirecting to /teacher/ ===');
      redirectToTeacherWebApp();
    }
    setState(() => _useWeb = useWeb);
  }

  @override
  Widget build(BuildContext context) {
    if (_useWeb == null || _useWeb == true) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    return DashboardPage(
      activeRole: 'teacher',
      onRoleChanged: (_) => widget.onRoleChanged(),
    );
  }
}

/// Admins move to the Next.js console at /admin/ in stages:
/// settings/admin_shell_web_cutover names who goes. Anyone not named, and
/// anyone who arrived through a class link (opened from here), keeps the
/// Flutter dashboard.
class _AdminDashboardOrWebRedirect extends StatefulWidget {
  final String role;
  final VoidCallback onRoleChanged;

  const _AdminDashboardOrWebRedirect({
    super.key,
    required this.role,
    required this.onRoleChanged,
  });

  @override
  State<_AdminDashboardOrWebRedirect> createState() =>
      _AdminDashboardOrWebRedirectState();
}

class _AdminDashboardOrWebRedirectState
    extends State<_AdminDashboardOrWebRedirect> {
  bool? _useWeb;

  @override
  void initState() {
    super.initState();
    _decide();
  }

  Future<void> _decide() async {
    final uid = FirebaseAuth.instance.currentUser?.uid ?? '';
    final useWeb = !JoinLinkService.openedFromClassLink &&
        await AdminWebCutover.shouldUseWebPage(AdminWebCutover.shell, uid);
    if (!mounted) return;
    if (useWeb) redirectToAdminWebApp();
    setState(() => _useWeb = useWeb);
  }

  @override
  Widget build(BuildContext context) {
    if (_useWeb != false) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    return DashboardPage(
      activeRole: widget.role,
      onRoleChanged: (_) => widget.onRoleChanged(),
    );
  }
}

class _StudentWebRedirect extends StatefulWidget {
  const _StudentWebRedirect();

  @override
  State<_StudentWebRedirect> createState() => _StudentWebRedirectState();
}

class _StudentWebRedirectState extends State<_StudentWebRedirect> {
  @override
  void initState() {
    super.initState();
    redirectToStudentWebApp();
  }

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(child: CircularProgressIndicator()),
    );
  }
}
