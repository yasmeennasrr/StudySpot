import 'package:flutter/widgets.dart';

import 'api/api_client.dart';
import 'audio/noise_recorder.dart';
import 'auth/session.dart';
import 'auth/token_store.dart';
import 'location/location_service.dart';
import 'notifications/push_service.dart';
import 'state/favorites_sync.dart';
import 'storage/local_flags.dart';

/// The app's shared objects, created once in main.dart. Tests build their own
/// with MockApiClient, MemoryTokenStore, MemoryFlags and FakeLocationService.
class AppServices {
  AppServices({
    required this.api,
    required this.tokens,
    required this.flags,
    required this.location,
    required this.push,
    NoiseRecorder? noise,
    this.loadNetworkImages = true,
  }) : noise = noise ?? RecordNoiseRecorder(),
        session = Session(api: api, tokens: tokens);

  final ApiClient api;
  final TokenStore tokens;
  final LocalFlags flags;
  final LocationService location;
  final PushService push;

  /// Microphone for noise samples (PB-19). Tests pass a FakeNoiseRecorder.
  final NoiseRecorder noise;
  final Session session;

  /// Saved places changed somewhere in the app (heart button, Saved tab).
  final FavoritesSync favorites = FavoritesSync();

  /// Whether the app downloads pictures from the internet: map tiles and place
  /// photos. Tests turn this off, since they have no network; the map pins and
  /// the photo placeholders still show.
  final bool loadNetworkImages;
}

/// Makes [AppServices] reachable from any widget: `AppScope.of(context)`.
class AppScope extends InheritedWidget {
  const AppScope({super.key, required this.services, required super.child});

  final AppServices services;

  static AppServices of(BuildContext context) {
    final scope = context.getInheritedWidgetOfExactType<AppScope>();
    assert(scope != null, 'No AppScope above this widget');
    return scope!.services;
  }

  @override
  bool updateShouldNotify(AppScope oldWidget) => oldWidget.services != services;
}
