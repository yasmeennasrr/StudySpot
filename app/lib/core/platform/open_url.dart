import 'open_url_stub.dart'
    if (dart.library.js_interop) 'open_url_web.dart' as platform;

/// Opens [url] in this browser tab and returns true, or returns false where the
/// app cannot open a web page by itself (Android, iOS, tests). M1: used to take
/// a staff member from the app's sign-in to the Staff Console.
///
/// A variable so tests can see what would be opened.
bool Function(String url) openUrlInThisTab = platform.openUrlInThisTab;

/// The real platform function, for tests that replaced [openUrlInThisTab].
const bool Function(String url) platformOpenUrlInThisTab = platform.openUrlInThisTab;
