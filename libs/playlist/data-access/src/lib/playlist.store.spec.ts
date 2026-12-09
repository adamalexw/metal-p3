import { TestBed } from '@angular/core/testing';
import { PlayerService, PlayerStore } from '@metal-p3/player/data-access';
import { PlaylistDto } from '@metal-p3/playlist/domain';
import { ErrorService } from '@metal-p3/shared/error';
import { NotificationService } from '@metal-p3/shared/feedback';
import { TrackService } from '@metal-p3/track/data-access';
import { of, throwError } from 'rxjs';
import { PlaylistService } from './playlist.service';
import { PlaylistStore } from './playlist.store';

const samplePlaylist: PlaylistDto = {
  id: 42,
  name: 'Thrash Classics',
  items: [{ id: 1, playlistId: 42, itemPath: '/music/test.mp3', itemIndex: 0 }],
};

describe('PlaylistStore', () => {
  let store: InstanceType<typeof PlaylistStore>;
  let playlistService: { deletePlaylist: jest.Mock };
  let playerStore: { close: jest.Mock };
  let notificationService: { showComplete: jest.Mock; showError: jest.Mock };

  beforeEach(() => {
    playlistService = {
      deletePlaylist: jest.fn(),
    };
    playerStore = {
      close: jest.fn(),
    };
    notificationService = {
      showComplete: jest.fn(),
      showError: jest.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        PlaylistStore,
        { provide: PlaylistService, useValue: playlistService },
        { provide: TrackService, useValue: {} },
        { provide: PlayerService, useValue: {} },
        { provide: PlayerStore, useValue: playerStore },
        { provide: ErrorService, useValue: { getError: (e: unknown) => (e instanceof Error ? e.message : String(e)) } },
        { provide: NotificationService, useValue: notificationService },
      ],
    });

    store = TestBed.inject(PlaylistStore);
  });

  it('removes the active playlist and closes the player when delete succeeds', () => {
    playlistService.deletePlaylist.mockReturnValue(of(void 0));
    store.addPlaylist(samplePlaylist);

    store.delete();

    expect(playlistService.deletePlaylist).toHaveBeenCalledWith(42);
    expect(store.active()).toBeUndefined();
    expect(store.entityMap()[42]).toBeUndefined();
    expect(playerStore.close).toHaveBeenCalledTimes(1);
  });

  it('does not close the player or remove the playlist when delete fails', () => {
    playlistService.deletePlaylist.mockReturnValue(throwError(() => new Error('delete failed')));
    store.addPlaylist(samplePlaylist);

    store.delete();

    expect(store.active()).toBe(42);
    expect(store.entityMap()[42]).toEqual(samplePlaylist);
    expect(playerStore.close).not.toHaveBeenCalled();
    expect(notificationService.showError).toHaveBeenCalledWith('delete failed', 'Delete Playlist');
  });

  it('does nothing when there is no active playlist', () => {
    store.delete();

    expect(playlistService.deletePlaylist).not.toHaveBeenCalled();
    expect(playerStore.close).not.toHaveBeenCalled();
  });
});
