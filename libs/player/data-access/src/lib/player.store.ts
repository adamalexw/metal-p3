import { computed, inject } from '@angular/core';
import { CoverService } from '@metal-p3/cover/data-access';
import { PlaylistItem } from '@metal-p3/player/domain';
import { shuffleArray } from '@metal-p3/player/util';
import { ErrorService } from '@metal-p3/shared/error';
import { BLANK_COVER } from '@metal-p3/shared/utils';
import { patchState, signalStore, withComputed, withMethods, withState } from '@ngrx/signals';
import { addEntities, addEntity, removeAllEntities, removeEntity, updateEntity, withEntities } from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { EMPTY, catchError, mergeMap, pipe, tap } from 'rxjs';

export interface PlayerState {
  visible: boolean;
  footerMode: boolean;
  showPlaylist: boolean;
  activeTrack: string | undefined;
}

const initialState: PlayerState = {
  visible: false,
  footerMode: true,
  showPlaylist: false,
  activeTrack: undefined,
};

export const PlayerStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withEntities<PlaylistItem>(),
  withComputed((store) => ({
    playlist: computed(() => [...store.entities()].sort((a, b) => a.index - b.index)),
    playlistSize: computed(() => store.entities().length),
    showPlayer: computed(() => store.entities().length > 0),
    playerOpen: computed(() => store.entities().length > 0 || store.visible()),
    activePlaylistItem: computed(() => {
      const id = store.activeTrack();
      return id ? store.entityMap()[id] : undefined;
    }),
    activeItemCover: computed(() => {
      const id = store.activeTrack();
      const item = id ? store.entityMap()[id] : undefined;
      return item?.cover ?? BLANK_COVER;
    }),
    playlistDuration: computed(() => store.entities().reduce((acc, curr) => acc + (curr.duration || 0), 0)),
  })),
  withComputed((store) => ({
    activeItemIndex: computed(() => {
      const id = store.activeTrack();
      return store.playlist().findIndex((item) => item.id === id);
    }),
  })),
  withComputed((store) => ({
    isFirstItemPlaying: computed(() => store.activeItemIndex() === 0),
    isLastItemPlaying: computed(() => store.activeItemIndex() === store.playlistSize() - 1),
    nextPlaylistItem: computed(() => {
      const index = store.activeItemIndex();
      const pl = store.playlist();
      return index >= 0 && index < pl.length - 1 ? pl[index + 1] : undefined;
    }),
  })),
  withMethods((store) => ({
    _getCoverSuccess(payload: { id: string; cover: string }) {
      patchState(store, updateEntity({ id: payload.id, changes: { cover: payload.cover } }));
      const source = store.entityMap()[payload.id];
      if (!source?.folder || !payload.cover) return;

      const others = store.entities().filter((i) => i.id !== payload.id && i.folder === source.folder && !i.cover);
      if (others.length) {
        const updaters = others.map((i) => updateEntity<PlaylistItem>({ id: i.id, changes: { cover: payload.cover } }));
        patchState(store, ...updaters);
      }
    },
  })),
  withMethods((store, coverService = inject(CoverService), errorService = inject(ErrorService)) => ({
    show() {
      patchState(store, { visible: true, footerMode: false, showPlaylist: false });
    },
    expand() {
      patchState(store, { footerMode: false, showPlaylist: false });
    },
    close() {
      this.clear();
      patchState(store, { visible: false, footerMode: true, showPlaylist: false });
    },
    toggleView() {
      patchState(store, { footerMode: !store.footerMode() });
    },
    togglePlaylist() {
      patchState(store, { showPlaylist: !store.showPlaylist() });
    },
    updateItem(update: { id: string; changes: Partial<PlaylistItem> }) {
      patchState(store, updateEntity(update));
    },
    updateItems(updates: { id: string; changes: Partial<PlaylistItem> }[]) {
      const updaters = updates.map((u) => updateEntity<PlaylistItem>(u));
      patchState(store, ...updaters);
    },
    play(id: string) {
      const previousId = store.activeTrack();

      if (previousId && previousId !== id) {
        const previous = store.entityMap()[previousId];
        if (previous) {
          const changes: Partial<PlaylistItem> = { playing: false, paused: false };
          // release the finished track's audio blob; replaying it re-fetches
          if (typeof previous.url === 'string' && previous.url.startsWith('blob:')) {
            URL.revokeObjectURL(previous.url);
            changes.url = undefined;
          }
          patchState(store, updateEntity({ id: previousId, changes }));
        }
      }

      patchState(store, { activeTrack: id }, updateEntity({ id, changes: { playing: true, paused: false } }));
    },
    pause() {
      const active = store.activePlaylistItem();
      if (active) {
        patchState(store, updateEntity({ id: active.id, changes: { playing: false, paused: true } }));
      }
    },
    playPrevious() {
      const index = store.activeItemIndex();
      const pl = store.playlist();
      if (index > 0 && pl[index - 1]) {
        this.play(pl[index - 1].id);
      }
    },
    playNext() {
      const index = store.activeItemIndex();
      const pl = store.playlist();
      if (index >= 0 && index < pl.length - 1 && pl[index + 1]) {
        this.play(pl[index + 1].id);
      }
    },
    addItem(track: PlaylistItem) {
      patchState(store, addEntity(track));
      this._getCover({ id: track.id, folder: track.folder || '' });
    },
    addItems(tracks: PlaylistItem[]) {
      patchState(store, addEntities(tracks));

      const active = store.activePlaylistItem();
      if (!active?.playing && !active?.paused && tracks[0]) {
        this.play(tracks[0].id);
      }

      const seenFolders = new Set<string>();
      tracks.forEach((track) => {
        const key = track.folder || track.id;
        if (!seenFolders.has(key)) {
          seenFolders.add(key);
          this._getCover({ id: track.id, folder: track.folder || '' });
        }
      });
    },
    remove(id: string) {
      const item = store.entityMap()[id];
      if (item) {
        if (typeof item.cover === 'string') URL.revokeObjectURL(item.cover);
        if (typeof item.url === 'string') URL.revokeObjectURL(item.url);
      }
      patchState(store, removeEntity(id));
    },
    clear() {
      store.entities().forEach((blob) => {
        if (typeof blob.cover === 'string') URL.revokeObjectURL(blob.cover);
        if (typeof blob.url === 'string') URL.revokeObjectURL(blob.url);
      });
      patchState(store, { activeTrack: undefined }, removeAllEntities());
    },
    replacePlaylist(tracks: PlaylistItem[]) {
      store.entities().forEach((blob) => {
        if (typeof blob.cover === 'string') URL.revokeObjectURL(blob.cover);
        if (typeof blob.url === 'string') URL.revokeObjectURL(blob.url);
      });

      patchState(store, { activeTrack: undefined }, removeAllEntities(), addEntities(tracks));

      if (tracks[0]) {
        this.play(tracks[0].id);
      }

      const seenFolders = new Set<string>();
      tracks.forEach((track) => {
        const key = track.folder || track.id;
        if (!seenFolders.has(key)) {
          seenFolders.add(key);
          this._getCover({ id: track.id, folder: track.folder || '' });
        }
      });
    },
    revokeUnusedBlobUrls(keepIds: Iterable<string>) {
      const keep = new Set(keepIds);
      const updaters = store
        .entities()
        .filter((item) => !keep.has(item.id) && typeof item.url === 'string' && item.url.startsWith('blob:'))
        .map((item) => {
          URL.revokeObjectURL(item.url as string);
          return updateEntity<PlaylistItem>({ id: item.id, changes: { url: undefined } });
        });

      if (updaters.length > 0) {
        patchState(store, ...updaters);
      }
    },
    restore(payload: { items: PlaylistItem[]; activeTrack: string | undefined; footerMode: boolean; playing: boolean }) {
      if (!payload.items.length) return;

      const resolvedActiveId =
        payload.activeTrack && payload.items.some((item) => item.id === payload.activeTrack) ? payload.activeTrack : payload.items[0].id;

      const restoredItems: PlaylistItem[] = payload.items.map((item, index) => ({
        ...item,
        index: typeof item.index === 'number' ? item.index : index,
        playing: item.id === resolvedActiveId ? payload.playing : false,
        paused: item.id === resolvedActiveId ? !payload.playing : false,
      }));

      patchState(
        store,
        {
          activeTrack: resolvedActiveId,
          footerMode: payload.footerMode,
          showPlaylist: false,
        },
        removeAllEntities(),
        addEntities(restoredItems),
      );

      const seenFolders = new Set<string>();
      restoredItems.forEach((track) => {
        const key = track.folder || track.id;
        if (!seenFolders.has(key)) {
          seenFolders.add(key);
          this._getCover({ id: track.id, folder: track.folder || '' });
        }
      });
    },
    shuffle() {
      const pl = [...store.playlist()];
      shuffleArray(pl);
      const updaters = pl.map((item, index) => updateEntity<PlaylistItem>({ id: item.id, changes: { index } }));
      patchState(store, ...updaters);
    },
    _getCover: rxMethod<{ id: string; folder: string }>(
      pipe(
        mergeMap(({ id, folder }) => {
          const existingCover = store.playlist().find((item) => item.folder === folder && typeof item.cover === 'string' && item.cover.startsWith('blob:'))?.cover ?? null;

          if (existingCover) {
            store._getCoverSuccess({ id, cover: existingCover });
            return EMPTY;
          }

          return coverService.getCover(folder).pipe(
            tap((cover) => store._getCoverSuccess({ id, cover })),
            catchError((error) => {
              patchState(store, updateEntity({ id, changes: { cover: errorService.getError(error) } }));
              return EMPTY;
            }),
          );
        }),
      ),
    ),
  })),
);
