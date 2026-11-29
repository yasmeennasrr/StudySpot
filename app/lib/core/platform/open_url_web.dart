// A web-only file, chosen by the conditional import in open_url.dart.
// ignore_for_file: avoid_web_libraries_in_flutter
import 'dart:js_interop';

@JS('window.location.assign')
external void _assign(String url);

/// Web: go to [url] in this tab (never blocked as a pop-up).
bool openUrlInThisTab(String url) {
  _assign(url);
  return true;
}
