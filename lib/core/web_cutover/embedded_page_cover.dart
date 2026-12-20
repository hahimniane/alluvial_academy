import 'package:flutter/foundation.dart';

/// Whether the app shell has something open over an embedded web page that the
/// page cannot detect from its own route.
///
/// Menus, dialogs, pickers and sheets are routes, so the page sees those by
/// itself. A `Scaffold` drawer is not: the shell reports it here through
/// `onDrawerChanged`.
final ValueNotifier<bool> shellDrawerOpen = ValueNotifier<bool>(false);
