import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  _resetSyncForTests,
  normalizeServerUrl,
  saveSyncServerUrl,
  syncQueuedItems,
  triggerAutoSync,
  type QueuedTransferItem,
} from '../lib/sync-service';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key: string) => store.get(key) ?? null),
      setItem: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
      }),
      removeItem: jest.fn(async (key: string) => {
        store.delete(key);
      }),
      clear: jest.fn(async () => {
        store.clear();
      }),
    },
  };
});

const mockDownloadToMusicAsync = jest.fn();
const mockSaveLrcSidecarAsync = jest.fn();
const mockSavePlaylistManifestAsync = jest.fn();

jest.mock('../../modules/metalp3-media', () => ({
  MetalP3Media: {
    downloadToMusicAsync: (...args: unknown[]) => mockDownloadToMusicAsync(...args),
    saveLrcSidecarAsync: (...args: unknown[]) => mockSaveLrcSidecarAsync(...args),
    savePlaylistManifestAsync: (...args: unknown[]) => mockSavePlaylistManifestAsync(...args),
  },
}));

const mockReconcileImportedPlaylists = jest.fn();
jest.mock('../lib/playlist-store', () => ({
  reconcileImportedPlaylists: () => mockReconcileImportedPlaylists(),
}));

describe('sync-service', () => {
  const originalFetch = global.fetch;

  beforeEach(async () => {
    _resetSyncForTests();
    await AsyncStorage.clear();
    mockDownloadToMusicAsync.mockReset().mockResolvedValue('content://media/external/audio/1');
    mockSaveLrcSidecarAsync.mockReset().mockResolvedValue(true);
    mockSavePlaylistManifestAsync.mockReset().mockResolvedValue(true);
    mockReconcileImportedPlaylists.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    _resetSyncForTests();
    global.fetch = originalFetch;
  });

  describe('normalizeServerUrl', () => {
    it('adds http scheme and default port 3333 when omitted', () => {
      expect(normalizeServerUrl('100.64.1.5')).toBe('http://100.64.1.5:3333');
      expect(normalizeServerUrl('my-pc')).toBe('http://my-pc:3333');
    });

    it('preserves explicit port and strips trailing slash', () => {
      expect(normalizeServerUrl('http://100.64.1.5:4000/')).toBe('http://100.64.1.5:4000');
      expect(normalizeServerUrl('https://my-pc.tail.ts.net/')).toBe('https://my-pc.tail.ts.net');
    });
  });

  describe('syncQueuedItems', () => {
    it('downloads tracks, sidecars, and playlists and acknowledges each item', async () => {
      const items: QueuedTransferItem[] = [
        {
          id: 'trk-1',
          type: 'track',
          folder: 'Metallica - Master of Puppets',
          filename: '01 - Battery.mp3',
          hasLrc: true,
          queuedAt: 1,
        },
        {
          id: 'pl-1',
          type: 'playlist',
          slug: 'road-trip',
          manifest: {
            version: 1,
            name: 'Road Trip',
            transferredAt: 2,
            tracks: [{ index: 0, relativePath: 'Metallica - Master of Puppets/01 - Battery.mp3' }],
          },
          queuedAt: 2,
        },
      ];

      const fetchMock = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ removed: true }) });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ items }) });
      });
      global.fetch = fetchMock as unknown as typeof fetch;

      const result = await syncQueuedItems('100.64.1.5');

      expect(result).toEqual({ syncedTracks: 1, syncedPlaylists: 1, failed: [] });
      expect(mockDownloadToMusicAsync).toHaveBeenCalledWith(
        'http://100.64.1.5:3333/api/transfer/file/trk-1',
        'Metallica - Master of Puppets',
        '01 - Battery.mp3',
      );
      expect(mockSaveLrcSidecarAsync).toHaveBeenCalledWith(
        'http://100.64.1.5:3333/api/transfer/file/trk-1?sidecar=lrc',
        'Metallica - Master of Puppets',
        '01 - Battery.lrc',
      );
      expect(mockSavePlaylistManifestAsync).toHaveBeenCalledWith('road-trip', JSON.stringify(items[1].manifest));
      expect(mockReconcileImportedPlaylists).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('http://100.64.1.5:3333/api/transfer/queue/trk-1', { method: 'DELETE' });
      expect(fetchMock).toHaveBeenCalledWith('http://100.64.1.5:3333/api/transfer/queue/pl-1', { method: 'DELETE' });
    });
  });

  describe('triggerAutoSync', () => {
    it('returns null without fetching when no server URL is saved', async () => {
      const fetchMock = jest.fn();
      global.fetch = fetchMock as unknown as typeof fetch;

      await expect(triggerAutoSync()).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('fails silently when the server is unreachable', async () => {
      await saveSyncServerUrl('100.64.1.5');
      global.fetch = jest.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;

      await expect(triggerAutoSync()).resolves.toBeNull();
    });

    it('automatically syncs queued tracks when a server URL is configured', async () => {
      await saveSyncServerUrl('100.64.1.5');
      const items: QueuedTransferItem[] = [
        {
          id: 'trk-2',
          type: 'track',
          folder: 'Band - Album',
          filename: '01 - Intro.mp3',
          hasLrc: false,
          queuedAt: 1,
        },
      ];
      global.fetch = jest.fn().mockImplementation((_url: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ removed: true }) });
        }
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ items }) });
      }) as unknown as typeof fetch;

      const result = await triggerAutoSync();
      expect(result).toEqual({ syncedTracks: 1, syncedPlaylists: 0, failed: [] });
      expect(mockDownloadToMusicAsync).toHaveBeenCalledTimes(1);
    });
  });
});
