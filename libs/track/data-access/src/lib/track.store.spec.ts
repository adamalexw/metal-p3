import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AlbumStore } from '@metal-p3/album/data-access';
import { BASE_PATH } from '@metal-p3/album/domain';
import { MetalArchivesAlbumTrack } from '@metal-p3/api-interfaces';
import { ErrorService } from '@metal-p3/shared/error';
import { NotificationService } from '@metal-p3/shared/feedback';
import { Track } from '@metal-p3/track/domain';
import { of, Subject } from 'rxjs';
import { TrackService } from './track.service';
import { TrackStore } from './track.store';

describe('TrackStore', () => {
  const initialTracks: Track[] = [
    {
      id: 1,
      trackNumber: '1',
      title: 'Old Track 1',
      file: '01.mp3',
      folder: 'Band - Album',
      fullPath: '/music/Band - Album/01.mp3',
    },
    {
      id: 2,
      trackNumber: '2',
      title: 'Old Track 2',
      file: '02.mp3',
      folder: 'Band - Album',
      fullPath: '/music/Band - Album/02.mp3',
    },
  ];

  const maTracksResponse: MetalArchivesAlbumTrack[] = [
    { id: 'ma-1', trackNumber: '01', title: 'MA Track One', hasLyrics: true },
    { id: 'ma-2', trackNumber: '02', title: 'MA Track Two', hasLyrics: false },
  ];

  let store: InstanceType<typeof TrackStore>;
  let trackService: { getTracks: jest.Mock; getMaTracks: jest.Mock };
  let notificationService: { showError: jest.Mock; showComplete: jest.Mock };

  beforeEach(() => {
    trackService = {
      getTracks: jest.fn(() => of(initialTracks)),
      getMaTracks: jest.fn(() => of(maTracksResponse)),
    };

    notificationService = {
      showError: jest.fn(),
      showComplete: jest.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        TrackStore,
        { provide: TrackService, useValue: trackService },
        { provide: ErrorService, useValue: { getError: jest.fn((e) => String(e)) } },
        { provide: NotificationService, useValue: notificationService },
        { provide: BASE_PATH, useValue: '/music' },
        {
          provide: AlbumStore,
          useValue: {
            selectedAlbum: signal(undefined),
            selectedAlbumId: signal(undefined),
            setTransferred: jest.fn(),
          },
        },
      ],
    });

    store = TestBed.inject(TrackStore);
    store.getTracks({ id: 1, folder: 'Band - Album' });
  });

  it('fetches MA tracks and applies track numbers and titles on the first call', () => {
    const maTracks$ = new Subject<MetalArchivesAlbumTrack[]>();
    trackService.getMaTracks.mockReturnValue(maTracks$.asObservable());

    store.applyMaTracks('https://www.metal-archives.com/albums/Band/Album/123');

    expect(store.gettingMaTracks()).toBe(true);
    expect(trackService.getMaTracks).toHaveBeenCalledTimes(1);

    maTracks$.next(maTracksResponse);
    maTracks$.complete();

    expect(store.gettingMaTracks()).toBe(false);
    expect(store.tracks().map((t) => ({ trackNumber: t.trackNumber, title: t.title }))).toEqual([
      { trackNumber: '01', title: 'MA Track One' },
      { trackNumber: '02', title: 'MA Track Two' },
    ]);
  });

  it('reuses cached MA tracks when called again for the same url', () => {
    const url = 'https://www.metal-archives.com/albums/Band/Album/123';
    store.applyMaTracks(url);
    expect(trackService.getMaTracks).toHaveBeenCalledTimes(1);

    store.updateTrack({ trackId: 1, changes: { title: 'Edited' } });
    expect(store.tracks()[0].title).toBe('Edited');

    store.applyMaTracks(url);
    expect(trackService.getMaTracks).toHaveBeenCalledTimes(1);
    expect(store.tracks()[0].title).toBe('MA Track One');
  });

  it('refetches MA tracks when called with a different url', () => {
    store.applyMaTracks('https://www.metal-archives.com/albums/Band/Album/123');

    const newResponse: MetalArchivesAlbumTrack[] = [
      { id: 'ma-3', trackNumber: '01', title: 'Different Track One', hasLyrics: false },
      { id: 'ma-4', trackNumber: '02', title: 'Different Track Two', hasLyrics: false },
    ];
    trackService.getMaTracks.mockReturnValue(of(newResponse));

    store.applyMaTracks('https://www.metal-archives.com/albums/Band/Album/456');

    expect(trackService.getMaTracks).toHaveBeenCalledTimes(2);
    expect(store.tracks().map((t) => t.title)).toEqual(['Different Track One', 'Different Track Two']);
  });
});
