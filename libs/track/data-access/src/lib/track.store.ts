import { computed, effect, inject } from '@angular/core';
import { AlbumStore } from '@metal-p3/album/data-access';
import { BASE_PATH } from '@metal-p3/album/domain';
import { MetalArchivesAlbumTrack } from '@metal-p3/api-interfaces';
import { ErrorService } from '@metal-p3/shared/error';
import { NotificationService } from '@metal-p3/shared/feedback';
import { Track } from '@metal-p3/track/domain';
import { patchState, signalStore, withComputed, withHooks, withMethods, withState, type } from '@ngrx/signals';
import { removeAllEntities, removeEntity, setAllEntities, updateEntity, withEntities } from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { catchError, concatMap, EMPTY, forkJoin, map, mergeMap, of, pipe, switchMap, tap, timeout } from 'rxjs';
import { TrackService } from './track.service';

export interface TrackState {
  loading: boolean;
  error?: string;
  gettingMaTracks: boolean;
  maTracksError?: string;
  maTracksUrl: string | undefined;
  savingTrackId?: number;
  transferringTrackId?: number;
}

export const TrackStore = signalStore(
  { providedIn: 'root' },
  withState<TrackState>({
    loading: false,
    error: undefined,
    gettingMaTracks: false,
    maTracksError: undefined,
    maTracksUrl: undefined,
  }),
  withEntities<Track>(),
  withEntities({ entity: type<MetalArchivesAlbumTrack>(), collection: 'maTracks' }),
  withComputed((store) => ({
    tracks: computed(() => store.entities()),
    maTracks: computed(() => store.maTracksEntities()),
    tracksDuration: computed(() => store.entities().reduce((total, track) => total + (track.duration || 0), 0)),
  })),
  withMethods(
    (
      store,
      service = inject(TrackService),
      errorService = inject(ErrorService),
      notificationService = inject(NotificationService),
      basePath = inject(BASE_PATH),
      albumStore = inject(AlbumStore)
    ) => {
      const applyMaTracksToEntities = (maTracks: MetalArchivesAlbumTrack[]) => {
        const updates: { id: number; changes: Partial<Track> }[] = [];

        store.entities().forEach((track, index) => {
          const maTrack = maTracks[index];
          if (maTrack) {
            updates.push({ id: track.id, changes: { trackNumber: maTrack.trackNumber, title: maTrack.title } });
          }
        });

        updates.forEach((update) => patchState(store, updateEntity(update)));
      };

      const getMetalArchivesTracks = rxMethod<{ url: string; applyToTracks?: boolean }>(
        pipe(
          tap(({ url }) =>
            patchState(
              store,
              { gettingMaTracks: true, maTracksError: undefined, maTracksUrl: url },
              removeAllEntities({ collection: 'maTracks' })
            )
          ),
          switchMap(({ url, applyToTracks }) =>
            service.getMaTracks(url).pipe(
              map((maTracks) => {
                patchState(store, { gettingMaTracks: false }, setAllEntities(maTracks, { collection: 'maTracks' }));
                if (applyToTracks) {
                  applyMaTracksToEntities(maTracks);
                }
              }),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                notificationService.showError(errorMessage, 'MA Tracks');
                patchState(store, { gettingMaTracks: false, maTracksError: errorMessage, maTracksUrl: undefined });
                return of();
              })
            )
          )
        )
      );

      return {
      getTracks: rxMethod<{ id: number; folder: string }>(
        pipe(
          tap(() => patchState(store, { loading: true, error: undefined }, removeAllEntities())),
          switchMap(({ folder }) =>
            service.getTracks(`${basePath}/${folder}`).pipe(
              map((tracks) => patchState(store, { loading: false }, setAllEntities(tracks))),
              catchError((error) => {
                patchState(store, { loading: false, error: errorService.getError(error) }, removeAllEntities());
                return of();
              })
            )
          )
        )
      ),

      saveTrack: rxMethod<{ track: Track }>(
        pipe(
          tap(({ track }) => patchState(store, updateEntity({ id: track.id, changes: { trackSaving: true, trackSavingError: undefined } }))),
          concatMap(({ track }) =>
            service.saveTrack(track).pipe(
              map(() => patchState(store, updateEntity({ id: track.id, changes: { ...track, trackSaving: false } }))),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                notificationService.showError(errorMessage, 'Save Track');
                patchState(store, updateEntity({ id: track.id, changes: { trackSaving: false, trackSavingError: errorMessage } }))
                return of();
              })
            )
          )
        )
      ),

      saveTracks: rxMethod<{ tracks: Track[] }>(
        pipe(
          tap(({ tracks }) => {
            const updates = tracks.map((track) => ({ id: track.id, changes: { trackSaving: true, trackSavingError: undefined } }));
            updates.forEach((update) => patchState(store, updateEntity(update)));
          }),
          mergeMap(({ tracks }) =>
            service.saveTracks(tracks).pipe(
              map(() => {
                const updates = tracks.map((track) => ({ id: track.id, changes: { ...track, trackSaving: false } }));
                updates.forEach((update) => patchState(store, updateEntity(update)));
                notificationService.showComplete('Tracks saved');
              }),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                const updates = tracks.map((track) => ({ id: track.id, changes: { trackSaving: false, trackSavingError: errorMessage } }));
                updates.forEach((update) => patchState(store, updateEntity(update)));
                notificationService.showError(errorMessage, 'Save Tracks');
                return of();
              })
            )
          )
        )
      ),

      getMetalArchivesTracks,

      applyMaTracks(url: string) {
        const maTracks = store.maTracks();
        if (maTracks.length && store.maTracksUrl() === url) {
          applyMaTracksToEntities(maTracks);
          return;
        }

        if (!store.gettingMaTracks()) {
          getMetalArchivesTracks({ url, applyToTracks: true });
        }
      },

      getLyrics: rxMethod<{ trackId: string }>(
        pipe(
          tap(({ trackId }) => patchState(store, updateEntity({ id: trackId, changes: { lyricsLoading: true } }, { collection: 'maTracks' }))),
          mergeMap(({ trackId }) =>
            service.getLyrics(trackId).pipe(
              timeout(60_000),
              map((lyrics) => patchState(store, updateEntity({ id: trackId, changes: { lyricsLoading: false, lyrics: lyrics || undefined, lyricsChecked: true } }, { collection: 'maTracks' }))),
              catchError(() => {
                patchState(store, updateEntity({ id: trackId, changes: { lyricsLoading: false, lyricsChecked: true } }, { collection: 'maTracks' }));
                return of();
              })
            )
          )
        )
      ),

      renameTrack: rxMethod<{ track: Track }>(
        pipe(
          tap(({ track }) => patchState(store, updateEntity({ id: track.id, changes: { trackRenaming: true, trackRenamingError: undefined } }))),
          mergeMap(({ track }) =>
            service.renameTrack(track).pipe(
              map(({ fullPath, file }) => patchState(store, updateEntity({ id: track.id, changes: { trackRenaming: false, fullPath, file } }))),
              catchError((error) => {
                const errorMessage = errorService.getError(error);
                notificationService.showError(errorMessage, 'Rename Track');
                patchState(store, updateEntity({ id: track.id, changes: { trackRenaming: false, trackRenamingError: errorMessage } }));
                return of();
              })
            )
          )
        )
      ),

      transferTrack: rxMethod<{ trackId: number }>(
        pipe(
          tap(({ trackId }) => patchState(store, updateEntity({ id: trackId, changes: { trackTransferring: true } }))),
          mergeMap(({ trackId }) => {
            const track = store.entityMap()[trackId];
            if (!track) return EMPTY;
            return service.transferTrack(track.fullPath).pipe(
              map(() => patchState(store, updateEntity({ id: trackId, changes: { trackTransferring: false } }))),
              catchError((error) => {
                patchState(store, updateEntity({ id: trackId, changes: { trackTransferring: false } }));
                notificationService.showError(`${errorService.getError(error)}`, 'Transfer Track');
                return of();
              })
            );
          })
        )
      ),

      transferAlbumTracks: rxMethod<{ trackIds: number[]; albumId: number }>(
        pipe(
          tap(({ trackIds }) => {
            const updates = trackIds.map((id) => ({ id, changes: { trackTransferring: true } }));
            updates.forEach((update) => patchState(store, updateEntity(update)));
          }),
          mergeMap(({ trackIds, albumId }) => {
            const observables = trackIds.map((trackId) => {
              const track = store.entityMap()[trackId];
              if (!track) return of(true);
              return service.transferTrack(track.fullPath).pipe(
                map(() => {
                  patchState(store, updateEntity({ id: trackId, changes: { trackTransferring: false } }));
                  return true;
                }),
                catchError((error) => {
                  patchState(store, updateEntity({ id: trackId, changes: { trackTransferring: false } }));
                  notificationService.showError(`${errorService.getError(error)}`, 'Transfer Track');
                  return of(false);
                })
              );
            });
            return forkJoin(observables).pipe(
              map((results) => {
                const allSuccess = results.every((r) => r === true);
                if (allSuccess) {
                  albumStore.setTransferred({ id: albumId, transferred: true });
                }
              })
            );
          })
        )
      ),

      deleteTrack: rxMethod<{ track: Track }>(
        pipe(
          tap(({ track }) => patchState(store, updateEntity({ id: track.id, changes: { trackDeleting: true, trackDeletionError: undefined } }))),
          mergeMap(({ track }) =>
            service.deleteTrack(track.fullPath || '').pipe(
              map(() => patchState(store, removeEntity(track.id))),
              catchError((error) => {
                patchState(store, updateEntity({ id: track.id, changes: { trackDeleting: false, trackDeletionError: errorService.getError(error) } }));
                return of();
              })
            )
          )
        )
      ),
      
      updateTrack: rxMethod<{ trackId: number; changes: Partial<Track> }>(
        pipe(tap(({ trackId, changes }) => patchState(store, updateEntity({ id: trackId, changes }))))
      ),
      
      updateTracks: rxMethod<{ updates: { id: number; changes: Partial<Track> }[] }>(
        pipe(tap(({ updates }) => updates.forEach((update) => patchState(store, updateEntity(update)))))
      ),
    };
  }
  ),
  withMethods((store, service = inject(TrackService)) => ({
    getSyncedLyrics: rxMethod<{ localTrackId: number; maTrackId: string; artist: string; track: string; album: string; durationSeconds: number }>(
      pipe(
        tap(({ localTrackId }) => patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: true, syncedLyricsStatus: undefined } }))),
        mergeMap(({ localTrackId, maTrackId, artist, track, album, durationSeconds }) =>
          service.getSyncedLyrics({ artist, track, album, durationSeconds }).pipe(
            timeout(20_000),
            map((result) => {
              if (result?.syncedLyrics && !result.instrumental) {
                patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: false, syncedLyrics: result.syncedLyrics || undefined, lyricsSource: 'synced', lyricsChecked: true } }));
              } else {
                patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: false, syncedLyricsStatus: 'empty' } }));
                // Fallback to getLyrics
                store.getLyrics({ trackId: maTrackId });
              }
            }),
            catchError(() => {
              patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: false, syncedLyricsStatus: 'error' } }));
              store.getLyrics({ trackId: maTrackId });
              return of();
            })
          )
        )
      )
    ),

    getLocalLyrics: rxMethod<{ localTrackId: number; artist: string; track: string; album: string; durationSeconds: number }>(
      pipe(
        tap(({ localTrackId }) => patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: true, syncedLyricsStatus: undefined } }))),
        mergeMap(({ localTrackId, artist, track, album, durationSeconds }) =>
          service.getSyncedLyrics({ artist, track, album, durationSeconds }).pipe(
            timeout(20_000),
            map((result) => {
              if (result && !result.instrumental && (result.syncedLyrics || result.plainLyrics)) {
                patchState(
                  store,
                  updateEntity({
                    id: localTrackId,
                    changes: {
                      lyricsLoading: false,
                      syncedLyrics: result.syncedLyrics || undefined,
                      lyrics: result.plainLyrics || undefined,
                      lyricsSource: result.syncedLyrics ? 'synced' : 'plain',
                      lyricsChecked: true,
                      syncedLyricsStatus: result.syncedLyrics ? undefined : 'empty',
                    },
                  })
                );
              } else {
                patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: false, lyricsChecked: true, syncedLyricsStatus: 'empty' } }));
              }
            }),
            catchError(() => {
              patchState(store, updateEntity({ id: localTrackId, changes: { lyricsLoading: false, lyricsChecked: true, syncedLyricsStatus: 'error' } }));
              return of();
            })
          )
        )
      )
    ),
  })),
  withHooks({
    onInit(store) {
      const albumStore = inject(AlbumStore);

      let previousId: number | undefined;
      let previousFolder: string | undefined;

      effect(() => {
        const album = albumStore.selectedAlbum();
        const selectedAlbumId = albumStore.selectedAlbumId?.();
        
        if (album) {
          if (previousId !== album.id || previousFolder !== album.folder) {
            previousId = album.id;
            previousFolder = album.folder;
            patchState(store, { maTracksUrl: undefined }, removeAllEntities({ collection: 'maTracks' }));
            store.getTracks({ id: album.id, folder: album.folder });
          }
        } else if (selectedAlbumId === undefined) {
          if (previousId !== undefined) {
            previousId = undefined;
            previousFolder = undefined;
            patchState(store, { maTracksUrl: undefined }, removeAllEntities(), setAllEntities<MetalArchivesAlbumTrack, 'maTracks'>([], { collection: 'maTracks' }));
          }
        }
      });
    }
  })
);
