import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type IgnoredGenreDto,
  type ReleaseRadarItemDto,
  type ReleaseRadarSortField,
  type ReleaseRadarSyncProgress,
  type SortDirection,
} from '@metal-p3/release-radar/domain';
import { ErrorService } from '@metal-p3/shared/error';
import { NotificationService } from '@metal-p3/shared/feedback';
import { patchState, signalStore, withHooks, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, concatMap, EMPTY, pipe, switchMap, tap } from 'rxjs';
import { ReleaseRadarService } from './release-radar.service';

const PAGE_SIZE = 50;

export interface ReleaseRadarState {
  items: ReleaseRadarItemDto[];
  total: number;
  hasMore: boolean;
  loaded: boolean;
  loading: boolean;
  loadingMore: boolean;
  syncing: boolean;
  syncProgress: ReleaseRadarSyncProgress | null;
  lastSyncedAt: string | null;
  sortBy: ReleaseRadarSortField;
  sortDirection: SortDirection;
  ignoredGenres: IgnoredGenreDto[];
  loadingGenres: boolean;
}

const initialState: ReleaseRadarState = {
  items: [],
  total: 0,
  hasMore: false,
  loaded: false,
  loading: false,
  loadingMore: false,
  syncing: false,
  syncProgress: null,
  lastSyncedAt: null,
  sortBy: 'releaseDate',
  sortDirection: 'asc',
  ignoredGenres: [],
  loadingGenres: false,
};

export const ReleaseRadarStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withMethods(
    (
      store,
      service = inject(ReleaseRadarService),
      errorService = inject(ErrorService),
      notificationService = inject(NotificationService),
    ) => {
      const loadFirstPage = rxMethod<void>(
        pipe(
          tap(() => patchState(store, { loading: true, loadingMore: false, items: [] })),
          switchMap(() =>
            service
              .list({
                skip: 0,
                take: PAGE_SIZE,
                sortBy: store.sortBy(),
                sortDirection: store.sortDirection(),
              })
              .pipe(
                tap((res) =>
                  patchState(store, {
                    items: res.items,
                    total: res.total,
                    hasMore: res.hasMore,
                    lastSyncedAt: res.lastSyncedAt ?? null,
                    syncing: res.syncing,
                    loaded: true,
                    loading: false,
                  }),
                ),
                catchError((error) => {
                  patchState(store, { loading: false });
                  notificationService.showError(errorService.getError(error), 'Load Release Radar');
                  return EMPTY;
                }),
              ),
          ),
        ),
      );

      const refreshLoaded = rxMethod<void>(
        pipe(
          switchMap(() =>
            service
              .list({
                skip: 0,
                take: Math.max(PAGE_SIZE, store.items().length),
                sortBy: store.sortBy(),
                sortDirection: store.sortDirection(),
              })
              .pipe(
                tap((res) =>
                  patchState(store, {
                    items: res.items,
                    total: res.total,
                    hasMore: res.hasMore,
                    lastSyncedAt: res.lastSyncedAt ?? null,
                    syncing: res.syncing,
                    loading: false,
                  }),
                ),
                catchError((error) => {
                  patchState(store, { loading: false });
                  notificationService.showError(errorService.getError(error), 'Refresh Release Radar');
                  return EMPTY;
                }),
              ),
          ),
        ),
      );

      const loadNextPage = rxMethod<void>(
        pipe(
          concatMap(() => {
            if (store.loading() || store.loadingMore() || !store.hasMore()) {
              return EMPTY;
            }
            patchState(store, { loadingMore: true });
            return service
              .list({
                skip: store.items().length,
                take: PAGE_SIZE,
                sortBy: store.sortBy(),
                sortDirection: store.sortDirection(),
              })
              .pipe(
                tap((res) =>
                  patchState(store, {
                    items: [...store.items(), ...res.items],
                    total: res.total,
                    hasMore: res.hasMore,
                    lastSyncedAt: res.lastSyncedAt ?? null,
                    syncing: res.syncing,
                    loadingMore: false,
                  }),
                ),
                catchError((error) => {
                  patchState(store, { loadingMore: false });
                  notificationService.showError(errorService.getError(error), 'Load More Releases');
                  return EMPTY;
                }),
              );
          }),
        ),
      );

      const removeItem = rxMethod<number>(
        pipe(
          concatMap((id) =>
            service.deleteItem(id).pipe(
              tap(() => {
                const nextItems = store.items().filter((item) => item.id !== id);
                patchState(store, {
                  items: nextItems,
                  total: Math.max(0, store.total() - 1),
                });
              }),
              catchError((error) => {
                notificationService.showError(errorService.getError(error), 'Remove Release');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const removeOwned = rxMethod<void>(
        pipe(
          concatMap(() =>
            service.removeOwned().pipe(
              tap((res) => {
                notificationService.showComplete(`Removed ${res.removed} already owned release(s)`);
                loadFirstPage();
              }),
              catchError((error) => {
                notificationService.showError(errorService.getError(error), 'Remove Owned Releases');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const loadIgnoredGenres = rxMethod<void>(
        pipe(
          tap(() => patchState(store, { loadingGenres: true })),
          switchMap(() =>
            service.getIgnoredGenres().pipe(
              tap((ignoredGenres) => patchState(store, { ignoredGenres, loadingGenres: false })),
              catchError((error) => {
                patchState(store, { loadingGenres: false });
                notificationService.showError(errorService.getError(error), 'Load Ignored Genres');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const addIgnoredGenre = rxMethod<string>(
        pipe(
          concatMap((name) =>
            service.createIgnoredGenre(name).pipe(
              tap((genre) => {
                const next = [...store.ignoredGenres(), genre].sort((a, b) => a.name.localeCompare(b.name));
                patchState(store, { ignoredGenres: next });
                if (store.loaded()) {
                  refreshLoaded();
                }
              }),
              catchError((error) => {
                notificationService.showError(errorService.getError(error), 'Add Ignored Genre');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const updateIgnoredGenre = rxMethod<{ id: number; name: string }>(
        pipe(
          concatMap(({ id, name }) =>
            service.updateIgnoredGenre(id, name).pipe(
              tap((updated) => {
                const next = store
                  .ignoredGenres()
                  .map((g) => (g.id === id ? updated : g))
                  .sort((a, b) => a.name.localeCompare(b.name));
                patchState(store, { ignoredGenres: next });
                if (store.loaded()) {
                  refreshLoaded();
                }
              }),
              catchError((error) => {
                notificationService.showError(errorService.getError(error), 'Update Ignored Genre');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const deleteIgnoredGenre = rxMethod<number>(
        pipe(
          concatMap((id) =>
            service.deleteIgnoredGenre(id).pipe(
              tap(() => {
                patchState(store, { ignoredGenres: store.ignoredGenres().filter((g) => g.id !== id) });
                if (store.loaded()) {
                  refreshLoaded();
                }
              }),
              catchError((error) => {
                notificationService.showError(errorService.getError(error), 'Delete Ignored Genre');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      const sync = rxMethod<boolean | void>(
        pipe(
          concatMap((forceFull) =>
            service.sync(forceFull === true).pipe(
              tap((res) => {
                if (res.alreadyRunning) {
                  patchState(store, { syncing: true });
                  notificationService.showComplete('Release Radar sync is already running');
                } else {
                  patchState(store, { syncing: true, syncProgress: null });
                  notificationService.showComplete('Release Radar sync started');
                }
              }),
              catchError((error) => {
                patchState(store, { syncing: false });
                notificationService.showError(errorService.getError(error), 'Sync Release Radar');
                return EMPTY;
              }),
            ),
          ),
        ),
      );

      return {
        loadFirstPage,
        loadNextPage,
        setSort(sortBy: ReleaseRadarSortField, sortDirection: SortDirection) {
          patchState(store, { sortBy, sortDirection });
          loadFirstPage();
        },
        sync,
        removeItem,
        removeOwned,
        loadIgnoredGenres,
        addIgnoredGenre,
        updateIgnoredGenre,
        deleteIgnoredGenre,
      };
    },
  ),
  withHooks({
    onInit(store) {
      const service = inject(ReleaseRadarService);
      const notificationService = inject(NotificationService);
      const destroyRef = inject(DestroyRef);

      service
        .syncProgress$()
        .pipe(takeUntilDestroyed(destroyRef))
        .subscribe((progress) => {
          patchState(store, { syncing: true, syncProgress: progress });
        });

      service
        .syncComplete$()
        .pipe(takeUntilDestroyed(destroyRef))
        .subscribe((result) => {
          patchState(store, {
            syncing: false,
            syncProgress: null,
            lastSyncedAt: result.lastSyncedAt,
          });
          notificationService.showComplete(
            `Release Radar synced: +${result.added} added, ${result.updated} updated, -${result.removedExpired} expired, -${result.removedOwned} owned`,
          );
          if (store.loaded()) {
            store.loadFirstPage();
          }
        });

      service
        .syncError$()
        .pipe(takeUntilDestroyed(destroyRef))
        .subscribe((message) => {
          patchState(store, { syncing: false, syncProgress: null });
          notificationService.showError(message || 'Sync failed', 'Release Radar Sync Error');
        });
    },
  }),
);
