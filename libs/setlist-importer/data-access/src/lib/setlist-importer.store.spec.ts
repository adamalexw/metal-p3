import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { PlayerStore } from '@metal-p3/player/data-access';
import { PlaylistService, PlaylistStore } from '@metal-p3/playlist/data-access';
import { PlaylistDto } from '@metal-p3/playlist/domain';
import { ImportedSetlist, ResolvedTrack } from '@metal-p3/setlist-importer/domain';
import { ErrorService } from '@metal-p3/shared/error';
import { NotificationService } from '@metal-p3/shared/feedback';
import { of, throwError } from 'rxjs';
import { SetlistImporterService } from './setlist-importer.service';
import { SetlistImporterStore } from './setlist-importer.store';

const matchedTrack: ResolvedTrack = {
  key: 'metallica::master of puppets',
  artist: 'Metallica',
  title: 'Master of Puppets',
  hintedAlbum: 'Master of Puppets',
  status: 'matched',
  match: {
    albumId: 1,
    albumName: 'Master of Puppets',
    folder: 'Metallica/Master of Puppets',
    fullPath: '/music/Metallica/Master of Puppets/02 - Master of Puppets.mp3',
    score: 0,
  },
  selected: true,
};

const missingTrack: ResolvedTrack = {
  key: 'metallica::orion',
  artist: 'Metallica',
  title: 'Orion',
  hintedAlbum: 'Master of Puppets',
  status: 'missing',
  selected: false,
};

const foundOrionTrack: ResolvedTrack = {
  ...missingTrack,
  status: 'matched',
  match: {
    albumId: 1,
    albumName: 'Master of Puppets',
    folder: 'Metallica/Master of Puppets',
    fullPath: '/music/Metallica/Master of Puppets/07 - Orion.mp3',
    score: 0.01,
  },
  selected: true,
};

describe('SetlistImporterStore', () => {
  let store: InstanceType<typeof SetlistImporterStore>;
  let importerService: { scrape: jest.Mock; match: jest.Mock };
  let playlistService: { createPlaylist: jest.Mock };
  let playlistStore: { addPlaylist: jest.Mock; loadPlaylist: jest.Mock };
  let playerStore: { show: jest.Mock };
  let notificationService: { showComplete: jest.Mock; showInfo: jest.Mock; showError: jest.Mock };
  let router: { navigate: jest.Mock };

  beforeEach(() => {
    importerService = {
      scrape: jest.fn(),
      match: jest.fn(),
    };
    playlistService = {
      createPlaylist: jest.fn(),
    };
    playlistStore = {
      addPlaylist: jest.fn(),
      loadPlaylist: jest.fn(),
    };
    playerStore = {
      show: jest.fn(),
    };
    notificationService = {
      showComplete: jest.fn(),
      showInfo: jest.fn(),
      showError: jest.fn(),
    };
    router = {
      navigate: jest.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        SetlistImporterStore,
        { provide: SetlistImporterService, useValue: importerService },
        { provide: PlaylistService, useValue: playlistService },
        { provide: PlaylistStore, useValue: playlistStore },
        { provide: PlayerStore, useValue: playerStore },
        { provide: NotificationService, useValue: notificationService },
        { provide: ErrorService, useValue: { getError: (e: unknown) => (e instanceof Error ? e.message : String(e)) } },
        { provide: Router, useValue: router },
      ],
    });

    store = TestBed.inject(SetlistImporterStore);
  });

  function seedTracks(tracks: ResolvedTrack[]) {
    importerService.match.mockReturnValueOnce(of(tracks));
    store.match();
  }

  describe('refreshTrack', () => {
    it('re-matches a single missing track and updates only that track when found', () => {
      seedTracks([{ ...matchedTrack, selected: false }, missingTrack]);
      importerService.match.mockReturnValueOnce(of([foundOrionTrack]));

      store.refreshTrack(missingTrack.key);

      expect(importerService.match).toHaveBeenLastCalledWith([
        {
          id: 'Metallica',
          url: '',
          artist: 'Metallica',
          tracks: [{ title: 'Orion', hintedAlbum: 'Master of Puppets' }],
        } satisfies ImportedSetlist,
      ]);
      expect(store.tracks()).toEqual([{ ...matchedTrack, selected: false }, foundOrionTrack]);
      expect(store.refreshingKeys()).toEqual([]);
      expect(notificationService.showComplete).toHaveBeenCalledWith('Found "Orion"');
    });

    it('notifies info when the track is still missing after refresh', () => {
      seedTracks([missingTrack]);
      importerService.match.mockReturnValueOnce(of([missingTrack]));

      store.refreshTrack(missingTrack.key);

      expect(store.tracks()).toEqual([missingTrack]);
      expect(store.refreshingKeys()).toEqual([]);
      expect(notificationService.showInfo).toHaveBeenCalledWith('"Orion" still not found');
    });

    it('clears refreshingKeys and reports error when refresh fails', () => {
      seedTracks([missingTrack]);
      importerService.match.mockReturnValueOnce(throwError(() => new Error('Network error')));

      store.refreshTrack(missingTrack.key);

      expect(store.refreshingKeys()).toEqual([]);
      expect(store.error()).toBe('Network error');
      expect(notificationService.showError).toHaveBeenCalledWith('Network error', 'Refresh Track');
    });
  });

  describe('refreshMissing', () => {
    it('re-matches all missing tracks while preserving existing matched selections', () => {
      const otherMissing: ResolvedTrack = {
        key: 'slayer::angel of death',
        artist: 'Slayer',
        title: 'Angel of Death',
        status: 'missing',
        selected: false,
      };
      seedTracks([{ ...matchedTrack, selected: false }, missingTrack, otherMissing]);
      importerService.match.mockReturnValueOnce(of([foundOrionTrack, otherMissing]));

      store.refreshMissing();

      expect(importerService.match).toHaveBeenLastCalledWith([
        {
          id: 'Metallica',
          url: '',
          artist: 'Metallica',
          tracks: [{ title: 'Orion', hintedAlbum: 'Master of Puppets' }],
        },
        {
          id: 'Slayer',
          url: '',
          artist: 'Slayer',
          tracks: [{ title: 'Angel of Death', hintedAlbum: undefined }],
        },
      ]);
      expect(store.tracks()).toEqual([{ ...matchedTrack, selected: false }, foundOrionTrack, otherMissing]);
      expect(store.refreshingKeys()).toEqual([]);
      expect(notificationService.showComplete).toHaveBeenCalledWith('Matched 1 track');
    });
  });

  describe('createPlaylist', () => {
    it('adds, loads, opens the playlist in the player, and navigates to root after saving', () => {
      seedTracks([matchedTrack, missingTrack]);
      const created: PlaylistDto = {
        id: 42,
        name: 'Metallica Live',
        items: [{ id: 100, playlistId: 42, itemPath: matchedTrack.match!.fullPath, itemIndex: 0 }],
      };
      playlistService.createPlaylist.mockReturnValueOnce(of(created));

      store.createPlaylist('Metallica Live');

      expect(playlistService.createPlaylist).toHaveBeenCalledWith({
        id: -1,
        name: 'Metallica Live',
        items: [{ id: -1, playlistId: -1, itemPath: matchedTrack.match!.fullPath, itemIndex: 0 }],
      });
      expect(store.creating()).toBe(false);
      expect(playlistStore.addPlaylist).toHaveBeenCalledWith(created);
      expect(playlistStore.loadPlaylist).toHaveBeenCalledWith(42);
      expect(playerStore.show).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/']);
    });
  });
});
