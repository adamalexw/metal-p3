jest.mock('chokidar', () => ({
  __esModule: true,
  default: { watch: jest.fn() },
}));

import { DbService } from '@metal-p3/shared/database';
import { FileSystemService } from '@metal-p3/shared/file-system';
import { MetalArchivesService } from '@metal-p3/shared/metal-archives';
import { TrackService } from '@metal-p3/track/api';
import { firstValueFrom, of } from 'rxjs';
import { AlbumGateway } from './album-gateway.service';
import { AlbumService } from './album.service';

describe('AlbumService.addAlbum concurrency', () => {
  const createHarness = () => {
    const bandsStore: Array<{ BandId: number; Name: string; Country: string | null; Genre: string | null; MetalArchiveUrl: string | null; Created: Date }> = [];
    const albumsStore: Array<{
      AlbumId: number;
      BandId: number;
      Folder: string;
      Name: string;
      Year: number;
      MetalArchiveUrl: string | null;
      IgnoreMetalArchives: boolean;
      Lyrics: boolean;
      Transferred: boolean;
      Played: boolean;
      Created: Date;
    }> = [];

    const dbService = {
      albums: jest.fn(async ({ where }: { where?: { Folder?: { equals?: string }; BandId?: number; Name?: string } }) => {
        const folder = where?.Folder?.equals;
        return albumsStore
          .filter((a) => (folder ? a.Folder === folder : a.BandId === where?.BandId && a.Name === where?.Name))
          .map((a) => ({ ...a, Band: bandsStore.find((b) => b.BandId === a.BandId) ?? null }));
      }),
      bands: jest.fn(async ({ Name }: { Name?: string }) => {
        await new Promise((r) => setTimeout(r, 15));
        return bandsStore.filter((b) => b.Name === Name);
      }),
      createBand: jest.fn(async ({ Name }: { Name: string }) => {
        const band = { BandId: bandsStore.length + 1, Name, Country: null, Genre: null, MetalArchiveUrl: null, Created: new Date() };
        bandsStore.push(band);
        return { ...band };
      }),
      createAlbum: jest.fn(async (data: { Folder: string; Name: string; Year: number; MetalArchiveUrl?: string; Band: { connect: { BandId: number } } }) => {
        const band = bandsStore.find((b) => b.BandId === data.Band.connect.BandId)!;
        const album = {
          AlbumId: albumsStore.length + 1,
          BandId: band.BandId,
          Folder: data.Folder,
          Name: data.Name,
          Year: data.Year,
          MetalArchiveUrl: data.MetalArchiveUrl ?? null,
          IgnoreMetalArchives: false,
          Lyrics: false,
          Transferred: false,
          Played: false,
          Created: new Date(),
        };
        albumsStore.push(album);
        return { ...album, Band: { ...band } };
      }),
      updateBand: jest.fn(async ({ where, data }: { where: { BandId: number }; data: { MetalArchiveUrl?: string; Country?: string; Genre?: string } }) => {
        const band = bandsStore.find((b) => b.BandId === where.BandId)!;
        if (data.MetalArchiveUrl) band.MetalArchiveUrl = data.MetalArchiveUrl;
        if (data.Country) band.Country = data.Country;
        if (data.Genre) band.Genre = data.Genre;
        return { ...band };
      }),
      updateAlbum: jest.fn(async ({ where, data }: { where: { AlbumId: number }; data: { Folder?: string } }) => {
        const album = albumsStore.find((a) => a.AlbumId === where.AlbumId)!;
        if (data.Folder) album.Folder = data.Folder;
        return { ...album };
      }),
    };

    const fileSystemService = {
      getFilename: jest.fn((p: string) => p.split(/[/\\]/).pop() ?? p),
      moveFilesToTheRoot: jest.fn(async () => undefined),
      getFiles: jest.fn(() => ['01.mp3']),
      filenameValidator: jest.fn((name: string) => name),
      renameWithRetry: jest.fn(async () => undefined),
    };

    const callOrder: string[] = [];
    const trackService = {
      getTags: jest.fn((filePath: string) => {
        if (filePath.includes('Album Two')) {
          return { artist: 'Iron Maiden', album: 'Album Two', year: '1984' };
        }
        return { artist: 'Iron Maiden', album: 'Album One', year: '1983' };
      }),
      getTracks: jest.fn((files: string[]) =>
        of(
          files.map((f, i) => ({
            id: i + 1,
            fullPath: f,
            folder: '/music/Iron Maiden - Album One',
            file: '01.mp3',
            trackNumber: '01',
            title: 'Track One',
          })),
        ),
      ),
      renameTrack: jest.fn(async () => {
        await new Promise((r) => setTimeout(r, 15));
        callOrder.push('renameTrack');
        return { file: '01 - Track One.mp3', fullPath: '/music/Iron Maiden - Album One/01 - Track One.mp3' };
      }),
      saveTracks: jest.fn(async () => {
        callOrder.push('saveTracks');
        return true;
      }),
    };

    const metalArchivesService = {
      findUrl: jest.fn((_artist: string, album: string) =>
        of({
          iTotalRecords: 1,
          aaData: [],
          results: [{ artistUrl: 'https://ma/band/1', albumUrl: `https://ma/album/${album}`, releaseType: 'Full-length' }],
        }),
      ),
      getBandProps: jest.fn(() => of({ country: 'United Kingdom', genre: 'Heavy Metal' })),
    };

    const service = new AlbumService(
      dbService as unknown as DbService,
      fileSystemService as unknown as FileSystemService,
      trackService as unknown as TrackService,
      metalArchivesService as unknown as MetalArchivesService,
      {} as AlbumGateway,
      '',
      50,
    );

    return { service, dbService, fileSystemService, trackService, metalArchivesService, callOrder };
  };

  it('serializes concurrent addAlbum calls so a new band is created and scraped only once', async () => {
    const { service, dbService, metalArchivesService } = createHarness();

    const [first, second] = await Promise.all([
      firstValueFrom(service.addAlbum('/music/Iron Maiden - Album One')),
      firstValueFrom(service.addAlbum('/music/Iron Maiden - Album Two')),
    ]);

    expect(dbService.createBand).toHaveBeenCalledTimes(1);
    expect(metalArchivesService.getBandProps).toHaveBeenCalledTimes(1);
    expect(first.bandId).toBe(second.bandId);
    expect(second.country).toBe('United Kingdom');
  });

  it('continues processing queued albums after an earlier addAlbum fails', async () => {
    const { service, fileSystemService } = createHarness();
    fileSystemService.getFiles.mockReturnValueOnce([]);

    const firstPromise = firstValueFrom(service.addAlbum('/music/Empty Folder'));
    const secondPromise = firstValueFrom(service.addAlbum('/music/Iron Maiden - Album One'));

    await expect(firstPromise).rejects.toThrow('no mp3 files found in folder');
    const second = await secondPromise;
    expect(second.album).toBe('Album One');
  });

  it('awaits track renames before propagating album metadata to tracks', async () => {
    const { service, callOrder } = createHarness();

    await firstValueFrom(service.addAlbum('/music/Iron Maiden - Album One'));

    expect(callOrder).toEqual(['renameTrack', 'saveTracks']);
  });
});
