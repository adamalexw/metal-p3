import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { PlayerStore } from '@metal-p3/player/data-access';
import { PlaylistService, PlaylistStore } from '@metal-p3/playlist/data-access';
import { PlaylistDto } from '@metal-p3/playlist/domain';
import { ImportedSetlist, ResolvedTrack } from '@metal-p3/setlist-importer/domain';
import { ErrorService } from '@metal-p3/shared/error';
import { NotificationService } from '@metal-p3/shared/feedback';
import { patchState, signalStore, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, concatMap, EMPTY, mergeMap, pipe, tap } from 'rxjs';
import { SetlistImporterService } from './setlist-importer.service';

export interface SetlistImporterState {
  urls: string[];
  setlists: ImportedSetlist[];
  tracks: ResolvedTrack[];
  scraping: boolean;
  matching: boolean;
  refreshingKeys: string[];
  creating: boolean;
  error: string | undefined;
}

const initialState: SetlistImporterState = {
  urls: [],
  setlists: [],
  tracks: [],
  scraping: false,
  matching: false,
  refreshingKeys: [],
  creating: false,
  error: undefined,
};

function tracksToSetlists(tracks: ResolvedTrack[]): ImportedSetlist[] {
  const byArtist = new Map<string, ResolvedTrack[]>();
  for (const track of tracks) {
    const list = byArtist.get(track.artist) ?? [];
    list.push(track);
    byArtist.set(track.artist, list);
  }

  return Array.from(byArtist.entries()).map(([artist, artistTracks]) => ({
    id: artist,
    url: '',
    artist,
    tracks: artistTracks.map((t) => ({ title: t.title, hintedAlbum: t.hintedAlbum })),
  }));
}

export const SetlistImporterStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withMethods(
    (store) => ({
      setUrls(urls: string[]) {
        patchState(store, { urls });
      },
      toggleTrackSelection(key: string) {
        patchState(store, (state) => ({
          tracks: state.tracks.map((t) => (t.key === key ? { ...t, selected: !t.selected } : t)),
        }));
      },
      setAllSelection(selected: boolean) {
        patchState(store, (state) => ({
          tracks: state.tracks.map((t) => (t.status === 'matched' ? { ...t, selected } : t)),
        }));
      },
      reset() {
        patchState(store, initialState);
      },
    })
  ),
  withMethods(
    (
      store,
      service = inject(SetlistImporterService),
      errorService = inject(ErrorService),
      notificationService = inject(NotificationService),
    ) => ({
      match: rxMethod<void>(
        pipe(
          tap(() => patchState(store, { matching: true, error: undefined })),
          concatMap(() =>
            service.match(store.setlists()).pipe(
              tap((tracks) => patchState(store, { matching: false, tracks })),
              catchError((error) => {
                patchState(store, { matching: false, error: errorService.getError(error) });
                return EMPTY;
              })
            )
          )
        )
      ),
      refreshTrack: rxMethod<string>(
        pipe(
          mergeMap((key) => {
            const track = store.tracks().find((t) => t.key === key);
            if (!track || store.refreshingKeys().includes(key)) {
              return EMPTY;
            }

            patchState(store, (state) => ({
              refreshingKeys: [...state.refreshingKeys, key],
              error: undefined,
            }));

            return service.match(tracksToSetlists([track])).pipe(
              tap((results) => {
                const updated = results.find((r) => r.key === key) ?? results[0];
                patchState(store, (state) => ({
                  refreshingKeys: state.refreshingKeys.filter((k) => k !== key),
                  tracks: updated ? state.tracks.map((t) => (t.key === key ? updated : t)) : state.tracks,
                }));

                if (updated?.status === 'matched') {
                  notificationService.showComplete(`Found "${updated.title}"`);
                } else {
                  notificationService.showInfo(`"${track.title}" still not found`);
                }
              }),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                patchState(store, (state) => ({
                  refreshingKeys: state.refreshingKeys.filter((k) => k !== key),
                  error: errorMessage,
                }));
                notificationService.showError(errorMessage, 'Refresh Track');
                return EMPTY;
              })
            );
          })
        )
      ),
      refreshMissing: rxMethod<void>(
        pipe(
          concatMap(() => {
            const missing = store.tracks().filter((t) => t.status === 'missing' && !store.refreshingKeys().includes(t.key));
            if (missing.length === 0) {
              return EMPTY;
            }

            const keys = missing.map((t) => t.key);
            const keySet = new Set(keys);
            patchState(store, (state) => ({
              refreshingKeys: [...state.refreshingKeys, ...keys],
              error: undefined,
            }));

            return service.match(tracksToSetlists(missing)).pipe(
              tap((results) => {
                const byKey = new Map(results.map((r) => [r.key, r]));
                const newlyMatched = results.filter((r) => r.status === 'matched').length;

                patchState(store, (state) => ({
                  refreshingKeys: state.refreshingKeys.filter((k) => !keySet.has(k)),
                  tracks: state.tracks.map((t) => byKey.get(t.key) ?? t),
                }));

                if (newlyMatched > 0) {
                  notificationService.showComplete(`Matched ${newlyMatched} track${newlyMatched === 1 ? '' : 's'}`);
                } else {
                  notificationService.showInfo('No additional tracks found');
                }
              }),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                patchState(store, (state) => ({
                  refreshingKeys: state.refreshingKeys.filter((k) => !keySet.has(k)),
                  error: errorMessage,
                }));
                notificationService.showError(errorMessage, 'Refresh Tracks');
                return EMPTY;
              })
            );
          })
        )
      ),
    })
  ),
  withMethods(
    (
      store,
      service = inject(SetlistImporterService),
      playlistService = inject(PlaylistService),
      errorService = inject(ErrorService),
      notificationService = inject(NotificationService),
      playlistStore = inject(PlaylistStore),
      playerStore = inject(PlayerStore),
      router = inject(Router),
    ) => ({
      scrape: rxMethod<void>(
        pipe(
          tap(() => patchState(store, { scraping: true, error: undefined })),
          concatMap(() =>
            service.scrape(store.urls()).pipe(
              tap((setlists) => {
                const firstError = setlists.find((s) => s.error)?.error;
                patchState(store, {
                  scraping: false,
                  setlists,
                  tracks: [],
                  refreshingKeys: [],
                  error: firstError || undefined,
                });
                
                // Automatically trigger match after scrape
                if (setlists.length > 0 && !firstError) {
                  setTimeout(() => store.match());
                }
              }),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                patchState(store, { scraping: false, error: errorMessage });
                return EMPTY;
              })
            )
          )
        )
      ),
      createPlaylist: rxMethod<string>(
        pipe(
          tap(() => patchState(store, { creating: true, error: undefined })),
          concatMap((name) => {
            const tracks = store.tracks();
            const items = tracks
              .filter((t) => t.selected && !!t.match)
              .map((t, index) => ({ id: -1, playlistId: -1, itemPath: t.match!.fullPath, itemIndex: index }));

            const dto: PlaylistDto = { id: -1, name, items };
            
            return playlistService.createPlaylist(dto).pipe(
              tap((playlist) => {
                patchState(store, { creating: false });
                notificationService.showComplete(`Playlist "${playlist.name}" created`);
                playlistStore.addPlaylist(playlist);
                playlistStore.loadPlaylist(playlist.id);
                playerStore.show();
                router.navigate(['/']);
              }),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                patchState(store, { creating: false, error: errorMessage });
                notificationService.showError(errorMessage, 'Create Playlist');
                return EMPTY;
              })
            );
          })
        )
      ),
    })
  )
);
