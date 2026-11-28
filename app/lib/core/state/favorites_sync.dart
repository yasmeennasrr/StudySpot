/// Tells every open screen that the user's favorites changed (FR-026, FR-027).
///
/// The Saved tab stays alive in the background (the shell keeps each tab's
/// state), so without this it would keep showing the list from when it was
/// first opened. FavoritesRepository calls [changed] after the backend accepts
/// an add or a remove; the Saved list and any open heart button listen.
///
/// Plain Dart, like the view models (SDS 8), so it is unit-testable.
class FavoritesSync {
  final List<void Function()> _listeners = [];

  /// The venue of the latest change, and whether it is now a favorite.
  String? lastVenueId;
  bool? lastIsFavorite;

  void addListener(void Function() listener) => _listeners.add(listener);

  void removeListener(void Function() listener) => _listeners.remove(listener);

  void changed(String venueId, {required bool isFavorite}) {
    lastVenueId = venueId;
    lastIsFavorite = isFavorite;
    for (final listener in List.of(_listeners)) {
      listener();
    }
  }
}
