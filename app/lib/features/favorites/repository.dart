import '../../core/api/api_client.dart';
import '../../core/models/venue.dart';
import '../../core/state/favorites_sync.dart';

/// PB-14: favorite venues of the signed-in user (FR-026, FR-027).
/// After a successful add or remove it tells [sync], so other screens update.
class FavoritesRepository {
  FavoritesRepository(this._api, {this.sync});

  final ApiClient _api;
  final FavoritesSync? sync;

  Future<List<VenueSummary>> list() => _api.listFavorites();

  Future<void> add(String venueId) async {
    await _api.addFavorite(venueId);
    sync?.changed(venueId, isFavorite: true);
  }

  Future<void> remove(String venueId) async {
    await _api.removeFavorite(venueId);
    sync?.changed(venueId, isFavorite: false);
  }
}
