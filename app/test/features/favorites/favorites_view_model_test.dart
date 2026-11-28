import 'package:flutter_test/flutter_test.dart';
import 'package:studyspot/core/api/api_error.dart';
import 'package:studyspot/core/state/favorites_sync.dart';
import 'package:studyspot/features/favorites/repository.dart';
import 'package:studyspot/features/favorites/view_model.dart';

import '../../helpers.dart';

/// Lets the background reload that a change starts finish.
Future<void> settle() => Future<void>.delayed(Duration.zero);

void main() {
  test('TC-M5-14 save a favorite, see it in the list, remove it; a failed removal is undone',
      () async {
    final w = TestWorld();
    final repo = FavoritesRepository(w.api);
    final id = w.api.venues.first.id;

    final heart = FavoriteToggleViewModel(repo, venueId: id, initial: false);
    await heart.toggle();
    expect(heart.isFavorite, isTrue);

    final list = FavoritesViewModel(repo);
    await list.load();
    expect(list.items.map((v) => v.id), [id]);

    w.api.failNext = ApiError.network;
    await list.remove(id);
    expect(list.items.map((v) => v.id), [id], reason: 'put back after failure');
    expect(list.actionError, ApiError.network.message);

    await list.remove(id);
    expect(list.items, isEmpty);
    expect(w.api.favoriteIds, isEmpty);
  });

  test(
      'TC-M5-16 the Saved list, already open, updates when a place is hearted or removed elsewhere; '
      'an open heart follows a removal from Saved', () async {
    final w = TestWorld();
    final sync = FavoritesSync();
    final repo = FavoritesRepository(w.api, sync: sync);
    final first = w.api.venues[0].id;
    final second = w.api.venues[1].id;

    // Saved tab opened first, while empty, and kept alive.
    final saved = FavoritesViewModel(repo, sync: sync);
    await saved.load();
    expect(saved.items, isEmpty);

    // Heart two places on their pages: the open list follows, no Reload needed.
    final heartA = FavoriteToggleViewModel(repo, venueId: first, initial: false, sync: sync);
    final heartB = FavoriteToggleViewModel(repo, venueId: second, initial: false, sync: sync);
    await heartA.toggle();
    await settle();
    expect(saved.items.map((v) => v.id), [first]);
    await heartB.toggle();
    await settle();
    expect(saved.items.map((v) => v.id).toSet(), {first, second});
    expect(saved.loading, isFalse, reason: 'quiet reload, no spinner');

    // Unheart on the page: it leaves the list.
    await heartA.toggle();
    await settle();
    expect(saved.items.map((v) => v.id), [second]);

    // Remove from Saved while the place page is still open: its heart empties.
    expect(heartB.isFavorite, isTrue);
    await saved.remove(second);
    await settle();
    expect(saved.items, isEmpty);
    expect(heartB.isFavorite, isFalse);

    // A failed heart does not touch the list.
    w.api.failNext = ApiError.network;
    await heartA.toggle();
    await settle();
    expect(heartA.isFavorite, isFalse);
    expect(saved.items, isEmpty);

    // Closed screens stop listening.
    saved.dispose();
    heartA.dispose();
    heartB.dispose();
    await FavoriteToggleViewModel(repo, venueId: first, initial: false, sync: sync).toggle();
    expect(saved.items, isEmpty);
  });
}
