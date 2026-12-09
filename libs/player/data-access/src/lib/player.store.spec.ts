import { TestBed } from '@angular/core/testing';
import { CoverService } from '@metal-p3/cover/data-access';
import { PlaylistItem } from '@metal-p3/player/domain';
import { ErrorService } from '@metal-p3/shared/error';
import { EMPTY } from 'rxjs';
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
});
