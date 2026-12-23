import { TestBed } from '@angular/core/testing';
import { CoverService } from '@metal-p3/cover/data-access';
import { PlaylistItem } from '@metal-p3/player/domain';
import { ErrorService } from '@metal-p3/shared/error';
import { EMPTY } from 'rxjs';
import { PlayerPersistenceService } from './player-persistence.service';
import { PlayerStore } from './player.store';

describe('PlayerStore', () => {
  let store: InstanceType<typeof PlayerStore>;
  let revokeObjectURLSpy: jest.Mock;

  beforeEach(() => {
    revokeObjectURLSpy = jest.fn();
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURLSpy,
      writable: true,
      configurable: true,
    });

    TestBed.configureTestingModule({
      providers: [
        PlayerStore,
        { provide: CoverService, useValue: { getCover: jest.fn(() => EMPTY) } },
        { provide: ErrorService, useValue: { getError: (e: unknown) => String(e) } },
      ],
    });

    store = TestBed.inject(PlayerStore);
  });

  it('clears playback state, revokes blob URLs, and closes the player on close()', () => {
    const item: PlaylistItem = {
      id: 'track-1',
      albumId: 1,
      index: 0,
      title: 'Master of Puppets',
      artist: 'Metallica',
      url: 'blob:audio-1',
      cover: 'blob:cover-1',
    };

    store.show();
    store.addItem(item);
    store.play(item.id);

    expect(store.playerOpen()).toBe(true);
    expect(store.activeTrack()).toBe('track-1');
    expect(store.activePlaylistItem()?.playing).toBe(true);

    store.close();

    expect(store.visible()).toBe(false);
    expect(store.playerOpen()).toBe(false);
    expect(store.playlistSize()).toBe(0);
    expect(store.activeTrack()).toBeUndefined();
    expect(store.activePlaylistItem()).toBeUndefined();
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:cover-1');
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:audio-1');
  });

  it('starts with the mobile playlist overlay hidden and expands directly to the player', () => {
    expect(store.footerMode()).toBe(true);
    expect(store.showPlaylist()).toBe(false);

    store.togglePlaylist();
    expect(store.showPlaylist()).toBe(true);

    store.expand();
    expect(store.footerMode()).toBe(false);
    expect(store.showPlaylist()).toBe(false);
  });

  it('computes nextPlaylistItem based on sorted playlist order', () => {
    store.addItems([
      { id: 't1', index: 0, title: 'Track 1', fullPath: '/a/1.mp3' },
      { id: 't2', index: 1, title: 'Track 2', fullPath: '/a/2.mp3' },
      { id: 't3', index: 2, title: 'Track 3', fullPath: '/a/3.mp3' },
    ]);

    expect(store.activeTrack()).toBe('t1');
    expect(store.nextPlaylistItem()?.id).toBe('t2');

    store.play('t2');
    expect(store.nextPlaylistItem()?.id).toBe('t3');

    store.play('t3');
    expect(store.nextPlaylistItem()).toBeUndefined();
  });

  it('revokes unused blob URLs while keeping active and next tracks', () => {
    store.addItems([
      { id: 't1', index: 0, title: 'Track 1', url: 'blob:t1' },
      { id: 't2', index: 1, title: 'Track 2', url: 'blob:t2' },
      { id: 't3', index: 2, title: 'Track 3', url: 'blob:t3' },
    ]);

    store.revokeUnusedBlobUrls(['t1', 't2']);

    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:t3');
    expect(revokeObjectURLSpy).not.toHaveBeenCalledWith('blob:t1');
    expect(revokeObjectURLSpy).not.toHaveBeenCalledWith('blob:t2');
    expect(store.entityMap()['t3']?.url).toBeUndefined();
    expect(store.entityMap()['t1']?.url).toBe('blob:t1');
    expect(store.entityMap()['t2']?.url).toBe('blob:t2');
  });

  it('restores playlist items, active track, footer mode, and playing state', () => {
    store.restore({
      items: [
        { id: 't1', index: 0, title: 'Track 1', folder: '/album-a' },
        { id: 't2', index: 1, title: 'Track 2', folder: '/album-a' },
      ],
      activeTrack: 't2',
      footerMode: false,
      playing: true,
    });

    expect(store.playlistSize()).toBe(2);
    expect(store.activeTrack()).toBe('t2');
    expect(store.activePlaylistItem()?.playing).toBe(true);
    expect(store.activePlaylistItem()?.paused).toBe(false);
    expect(store.footerMode()).toBe(false);
  });
});

describe('PlayerPersistenceService', () => {
  let service: PlayerPersistenceService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [PlayerPersistenceService],
    });
    service = TestBed.inject(PlayerPersistenceService);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('saves and loads sanitized playback state without blob URLs', () => {
    service.save({
      playlist: [
        {
          id: 't1',
          index: 0,
          title: 'Track 1',
          fullPath: '/music/1.mp3',
          url: 'blob:http://localhost/audio-1',
          cover: 'blob:http://localhost/cover-1',
          playing: true,
          error: 'transient',
        },
      ],
      activeTrack: 't1',
      wasPlaying: true,
      currentTime: 42.5,
      footerMode: false,
      volume: 0.75,
    });

    const loaded = service.load();
    expect(loaded).not.toBeNull();
    expect(loaded?.activeTrack).toBe('t1');
    expect(loaded?.wasPlaying).toBe(true);
    expect(loaded?.currentTime).toBe(42.5);
    expect(loaded?.footerMode).toBe(false);
    expect(loaded?.volume).toBe(0.75);
    expect(loaded?.playlist[0].url).toBeUndefined();
    expect(loaded?.playlist[0].cover).toBeUndefined();
    expect(loaded?.playlist[0].error).toBeUndefined();
    expect(loaded?.playlist[0].playing).toBeUndefined();
  });

  it('clears storage when saving an empty playlist', () => {
    service.save({
      playlist: [{ id: 't1', index: 0, title: 'Track 1' }],
      activeTrack: 't1',
      wasPlaying: false,
      currentTime: 0,
      footerMode: true,
      volume: 1,
    });
    expect(service.load()).not.toBeNull();

    service.save({
      playlist: [],
      activeTrack: undefined,
      wasPlaying: false,
      currentTime: 0,
      footerMode: true,
      volume: 1,
    });
    expect(service.load()).toBeNull();
  });
});
