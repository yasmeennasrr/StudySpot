import '../../core/api/api_error.dart';
import '../../core/models/venue.dart';
import '../../core/state/favorites_sync.dart';
import '../../core/state/view_model.dart';
import 'repository.dart';

/// PB-14 / UC-07: view favorites and remove one (FR-027).
/// With [sync], the list reloads whenever a place is saved or removed
/// anywhere in the app, such as the heart on a place page.
class FavoritesViewModel extends ViewModel {
  FavoritesViewModel(this._repository, {this.sync}) {
    sync?.addListener(_onFavoritesChanged);
  }

  final FavoritesRepository _repository;
  final FavoritesSync? sync;

  /// Removals started from this list, so their own echo does not reload it.
  final Set<String> _removing = {};

  bool loading = true;
  String? loadError;

  /// Shown briefly after a failed removal.
  String? actionError;
  List<VenueSummary> items = const [];

  /// [quiet] keeps the current list on screen while it reloads (no spinner),
  /// and keeps it if the reload fails.
  Future<void> load({bool quiet = false}) async {
    if (!quiet) {
      loading = true;
      loadError = null;
      notify();
    }
    try {
      items = await _repository.list();
      loadError = null;
    } on ApiError catch (e) {
      if (!quiet) loadError = e.message;
    } finally {
      loading = false;
      notify();
    }
  }

  void _onFavoritesChanged() {
    final id = sync?.lastVenueId;
    if (id != null && _removing.contains(id)) return;
    load(quiet: !loading && loadError == null);
  }

  @override
  void dispose() {
    sync?.removeListener(_onFavoritesChanged);
    super.dispose();
  }

  /// Removes at once on screen; puts it back if the backend refuses.
  Future<void> remove(String venueId) async {
    final before = items;
    items = items.where((v) => v.id != venueId).toList();
    actionError = null;
    notify();
    _removing.add(venueId);
    try {
      await _repository.remove(venueId);
    } on ApiError catch (e) {
      items = before;
      actionError = e.message;
      notify();
    } finally {
      _removing.remove(venueId);
    }
  }
}

/// The heart button on a venue (used by M6 on the details screen, FR-026).
/// With [sync], it also follows changes made elsewhere, such as removing the
/// place from the Saved tab while its page is still open.
class FavoriteToggleViewModel extends ViewModel {
  FavoriteToggleViewModel(
    this._repository, {
    required this.venueId,
    required bool initial,
    this.sync,
  }) : isFavorite = initial {
    sync?.addListener(_onFavoritesChanged);
  }

  final FavoritesRepository _repository;
  final FavoritesSync? sync;
  final String venueId;
  bool isFavorite;
  bool busy = false;
  String? error;

  Future<void> toggle() async {
    if (busy) return;
    final wanted = !isFavorite;
    isFavorite = wanted;
    busy = true;
    error = null;
    notify();
    try {
      if (wanted) {
        await _repository.add(venueId);
      } else {
        await _repository.remove(venueId);
      }
    } on ApiError catch (e) {
      isFavorite = !wanted;
      error = e.message;
    } finally {
      busy = false;
      notify();
    }
  }

  void _onFavoritesChanged() {
    final sync = this.sync!;
    if (busy || sync.lastVenueId != venueId) return;
    if (sync.lastIsFavorite != isFavorite) {
      isFavorite = sync.lastIsFavorite!;
      notify();
    }
  }

  @override
  void dispose() {
    sync?.removeListener(_onFavoritesChanged);
    super.dispose();
  }
}
