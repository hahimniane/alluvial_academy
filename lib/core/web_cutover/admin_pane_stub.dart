/// Native builds are never a pane of the web console.
bool get isAdminPane => false;

Stream<Object?> get adminShellMessages => const Stream.empty();

void tellAdminShell(String type, {String token = ''}) {}
