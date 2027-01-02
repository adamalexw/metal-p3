jest.mock('nanoid', () => ({ nanoid: () => 'mock-id' }));

import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatIconTestingModule } from '@angular/material/icon/testing';
import { API } from '@metal-p3/album/domain';
import { CoverService } from '@metal-p3/cover/data-access';
import { PlayerPersistenceService, PlayerStore } from '@metal-p3/player/data-access';
import { PlaylistStore } from '@metal-p3/playlist/data-access';
import { ErrorService } from '@metal-p3/shared/error';
import { ArtworkThemeService } from '@metal-p3/shared/utils';
import { TrackService } from '@metal-p3/track/data-access';
import { EMPTY, of } from 'rxjs';
import { PlayerShellComponent } from './player-shell.component';

describe('PlayerShellComponent', () => {
  let fixture: ComponentFixture<PlayerShellComponent>;
  let store: InstanceType<typeof PlayerStore>;
  let persistence: PlayerPersistenceService;
  let trackServiceMock: {
    getPlayTrackUrl: jest.Mock;
    playTrack: jest.Mock;
  };
  let playSpy: jest.Mock;
  let pauseSpy: jest.Mock;
  let loadSpy: jest.Mock;

  const createBlobUrl = jest.fn(() => 'blob:preloaded-track-2');
  const revokeBlobUrl = jest.fn();

  beforeEach(() => {
    localStorage.clear();
    createBlobUrl.mockClear();
    revokeBlobUrl.mockClear();

    Object.defineProperty(URL, 'createObjectURL', {
      value: createBlobUrl,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeBlobUrl,
      writable: true,
      configurable: true,
    });

    playSpy = jest.fn(() => Promise.resolve());
    pauseSpy = jest.fn();
    loadSpy = jest.fn();

    jest.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(playSpy);
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(pauseSpy);
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(loadSpy);

    trackServiceMock = {
      getPlayTrackUrl: jest.fn((file: string, cacheBust?: number) =>
        cacheBust !== undefined ? `http://api/track/playTrack?file=${encodeURIComponent(file)}&_r=${cacheBust}` : `http://api/track/playTrack?file=${encodeURIComponent(file)}`,
      ),
      playTrack: jest.fn(() => of(new Blob(['audio-data'], { type: 'audio/mpeg' }))),
    };

    TestBed.configureTestingModule({
      imports: [PlayerShellComponent, MatIconTestingModule],
      providers: [
        provideHttpClient(),
        { provide: API, useValue: 'http://api/' },
        PlayerStore,
        PlayerPersistenceService,
        { provide: TrackService, useValue: trackServiceMock },
        { provide: CoverService, useValue: { getCover: jest.fn(() => EMPTY) } },
        { provide: ErrorService, useValue: { getError: (e: unknown) => String(e) } },
        { provide: ArtworkThemeService, useValue: { applyThemeToElement: jest.fn(), clearTheme: jest.fn() } },
        {
          provide: PlaylistStore,
          useValue: {
            entities: jest.fn(() => []),
            active: jest.fn(() => undefined),
            activePlaylist: jest.fn(() => undefined),
            transferring: jest.fn(() => false),
            loading: jest.fn(() => false),
            loadPlaylists: jest.fn(),
            clearActive: jest.fn(),
            removeBackendItem: jest.fn(),
          },
        },
      ],
    });

    store = TestBed.inject(PlayerStore);
    persistence = TestBed.inject(PlayerPersistenceService);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    localStorage.clear();
  });

  function createComponent(): HTMLAudioElement {
    fixture = TestBed.createComponent(PlayerShellComponent);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('audio') as HTMLAudioElement;
  }

  it('preloads the next track once the current track starts playing and swaps to it seamlessly on ended', () => {
    const audioEl = createComponent();

    store.addItems([
      { id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' },
      { id: 't2', index: 1, title: 'Track 2', fullPath: '/music/2.mp3' },
    ]);
    fixture.detectChanges();

    expect(audioEl.src).toContain(encodeURIComponent('/music/1.mp3'));
    // Next track is not preloaded until current track starts playing
    expect(trackServiceMock.playTrack).not.toHaveBeenCalled();

    // Current track starts playing -> triggers preload of Track 2
    audioEl.dispatchEvent(new Event('playing'));
    fixture.detectChanges();

    expect(trackServiceMock.playTrack).toHaveBeenCalledWith('/music/2.mp3');
    expect(store.entityMap()['t2']?.url).toBe('blob:preloaded-track-2');

    // Track 1 finishes -> synchronously switches to preloaded blob URL for Track 2
    playSpy.mockClear();
    audioEl.dispatchEvent(new Event('ended'));

    expect(store.activeTrack()).toBe('t2');
    expect(audioEl.src).toBe('blob:preloaded-track-2');
    expect(playSpy).toHaveBeenCalled();
  });

  it('recovers from a stalled or errored stream without losing playback position', () => {
    jest.useFakeTimers();
    const audioEl = createComponent();

    store.addItems([{ id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' }]);
    fixture.detectChanges();

    Object.defineProperty(audioEl, 'currentTime', { value: 65, writable: true, configurable: true });
    audioEl.dispatchEvent(new Event('timeupdate'));
    audioEl.dispatchEvent(new Event('playing'));

    // Simulate stream error
    playSpy.mockClear();
    loadSpy.mockClear();
    audioEl.dispatchEvent(new Event('error'));

    // First retry backoff is 1000ms
    jest.advanceTimersByTime(1000);

    expect(trackServiceMock.getPlayTrackUrl).toHaveBeenLastCalledWith('/music/1.mp3', expect.any(Number));
    expect(loadSpy).toHaveBeenCalled();
    expect(playSpy).toHaveBeenCalled();

    // Simulate audio element resetting currentTime to 0 on reload, then firing loadedmetadata
    audioEl.currentTime = 0;
    Object.defineProperty(audioEl, 'duration', { value: 240, configurable: true });
    audioEl.dispatchEvent(new Event('loadedmetadata'));

    expect(audioEl.currentTime).toBe(65);
  });

  it('restores persisted playlist and resumes playback after browser reload', () => {
    persistence.save({
      playlist: [
        { id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' },
        { id: 't2', index: 1, title: 'Track 2', fullPath: '/music/2.mp3' },
      ],
      activeTrack: 't2',
      wasPlaying: true,
      currentTime: 93,
      footerMode: false,
      volume: 0.8,
    });

    const audioEl = createComponent();

    expect(store.playlistSize()).toBe(2);
    expect(store.activeTrack()).toBe('t2');
    expect(store.activePlaylistItem()?.playing).toBe(true);
    expect(store.footerMode()).toBe(false);
    expect(audioEl.volume).toBe(0.8);
    expect(audioEl.src).toContain(encodeURIComponent('/music/2.mp3'));
    expect(playSpy).toHaveBeenCalled();

    // Pending seek applies once metadata loads
    Object.defineProperty(audioEl, 'duration', { value: 200, configurable: true });
    audioEl.dispatchEvent(new Event('loadedmetadata'));
    expect(audioEl.currentTime).toBe(93);
  });

  it('falls back to resuming on first user gesture if browser blocks autoplay on reload', async () => {
    const notAllowedError = Object.assign(new Error('Autoplay blocked'), { name: 'NotAllowedError' });
    playSpy.mockImplementationOnce(() => Promise.reject(notAllowedError));

    persistence.save({
      playlist: [{ id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' }],
      activeTrack: 't1',
      wasPlaying: true,
      currentTime: 30,
      footerMode: true,
      volume: 1,
    });

    createComponent();
    await Promise.resolve();
    await Promise.resolve();

    // Paused in UI while waiting for user gesture
    expect(store.activePlaylistItem()?.playing).toBe(false);
    expect(store.activePlaylistItem()?.paused).toBe(true);

    // First click anywhere on the page resumes playback
    playSpy.mockClear();
    window.dispatchEvent(new MouseEvent('click'));

    expect(store.activePlaylistItem()?.playing).toBe(true);
    expect(playSpy).toHaveBeenCalled();
  });

  it('preloads subsequent tracks while screen is locked without waiting for Angular change detection', () => {
    let blobIndex = 0;
    createBlobUrl.mockImplementation(() => `blob:preloaded-${++blobIndex}`);
    const audioEl = createComponent();

    store.addItems([
      { id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' },
      { id: 't2', index: 1, title: 'Track 2', fullPath: '/music/2.mp3' },
      { id: 't3', index: 2, title: 'Track 3', fullPath: '/music/3.mp3' },
    ]);
    fixture.detectChanges();

    // Screen is on: Track 1 starts playing -> Track 2 preloads
    audioEl.dispatchEvent(new Event('playing'));
    expect(trackServiceMock.playTrack).toHaveBeenCalledWith('/music/2.mp3');
    expect(store.entityMap()['t2']?.url).toBe('blob:preloaded-1');

    // Screen is now LOCKED (no fixture.detectChanges() / no requestAnimationFrame):
    // Track 1 ends -> Track 2 plays from blob AND immediately preloads Track 3
    audioEl.dispatchEvent(new Event('ended'));
    expect(store.activeTrack()).toBe('t2');
    expect(audioEl.src).toBe('blob:preloaded-1');
    expect(trackServiceMock.playTrack).toHaveBeenCalledWith('/music/3.mp3');
    expect(store.entityMap()['t3']?.url).toBe('blob:preloaded-2');

    // Track 2 ends -> Track 3 plays immediately from its preloaded blob
    playSpy.mockClear();
    audioEl.dispatchEvent(new Event('ended'));
    expect(store.activeTrack()).toBe('t3');
    expect(audioEl.src).toBe('blob:preloaded-2');
    expect(playSpy).toHaveBeenCalled();
  });

  it('switches tracks immediately on onNext() (lock-screen/MediaSession) without waiting for change detection', () => {
    const audioEl = createComponent();

    store.addItems([
      { id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' },
      { id: 't2', index: 1, title: 'Track 2', fullPath: '/music/2.mp3' },
    ]);
    fixture.detectChanges();

    playSpy.mockClear();
    fixture.componentInstance.onNext();

    expect(store.activeTrack()).toBe('t2');
    expect(audioEl.src).toContain(encodeURIComponent('/music/2.mp3'));
    expect(playSpy).toHaveBeenCalled();
  });

  it('resumes playback on screen unlock if Chrome paused audio while hidden', () => {
    const audioEl = createComponent();

    store.addItems([{ id: 't1', index: 0, title: 'Track 1', fullPath: '/music/1.mp3' }]);
    fixture.detectChanges();

    Object.defineProperty(audioEl, 'paused', { value: true, configurable: true });
    Object.defineProperty(audioEl, 'ended', { value: false, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

    playSpy.mockClear();
    document.dispatchEvent(new Event('visibilitychange'));

    expect(playSpy).toHaveBeenCalled();
  });
});
