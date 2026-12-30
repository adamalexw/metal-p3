import type { PrismaService } from '@metal-p3/shared/database';
import type { MetalArchivesService, UpcomingReleaseRow } from '@metal-p3/shared/metal-archives';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { ReleaseRadarGateway } from './release-radar-gateway.service';
import { ReleaseRadarService } from './release-radar.service';

interface MockReleaseRow {
  ReleaseRadarId: number;
  Band: string;
  BandUrl: string | null;
  Album: string;
  AlbumUrl: string | null;
  Type: string;
  Genre: string;
  ReleaseDate: Date;
  ReleaseDateText: string;
  DateAdded: Date | null;
  BandKey: string;
  AlbumKey: string;
  Created: Date;
}

interface MockIgnoredGenre {
  IgnoredGenreId: number;
  Name: string;
  NameKey: string;
  Created: Date;
}

const createMockDeps = () => {
  let nextRadarId = 1;
  let nextGenreId = 1;
  const radarRows: MockReleaseRow[] = [];
  const ignoredGenres: MockIgnoredGenre[] = [];
  const bands: { Name: string; MetalArchiveUrl: string | null; _count: { Album: number } }[] = [];
  const albums: { Name: string | null; MetalArchiveUrl: string | null; Band: { Name: string } | null }[] = [];
  let syncState: { Id: number; LastSyncedAt: Date | null; LastDateAdded: Date | null } | null = null;

  const prisma = {
    band: {
      findMany: jest.fn(async () => bands),
    },
    album: {
      findMany: jest.fn(async () => albums),
    },
    releaseRadar: {
      findMany: jest.fn(async () => [...radarRows]),
      findUnique: jest.fn(async ({ where }: { where: { BandKey_AlbumKey: { BandKey: string; AlbumKey: string } } }) => {
        const { BandKey, AlbumKey } = where.BandKey_AlbumKey;
        return radarRows.find((r) => r.BandKey === BandKey && r.AlbumKey === AlbumKey) ?? null;
      }),
      upsert: jest.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { BandKey_AlbumKey: { BandKey: string; AlbumKey: string } };
          create: Omit<MockReleaseRow, 'ReleaseRadarId' | 'Created'>;
          update: Partial<MockReleaseRow>;
        }) => {
          const { BandKey, AlbumKey } = where.BandKey_AlbumKey;
          const idx = radarRows.findIndex((r) => r.BandKey === BandKey && r.AlbumKey === AlbumKey);
          if (idx >= 0) {
            radarRows[idx] = { ...radarRows[idx], ...update };
            return radarRows[idx];
          }
          const created: MockReleaseRow = {
            ReleaseRadarId: nextRadarId++,
            Created: new Date(),
            ...create,
          };
          radarRows.push(created);
          return created;
        },
      ),
      delete: jest.fn(async ({ where }: { where: { ReleaseRadarId: number } }) => {
        const idx = radarRows.findIndex((r) => r.ReleaseRadarId === where.ReleaseRadarId);
        if (idx >= 0) {
          return radarRows.splice(idx, 1)[0];
        }
        throw new Error('Not found');
      }),
      deleteMany: jest.fn(
        async ({
          where,
        }: {
          where: {
            BandKey?: string;
            AlbumKey?: string;
            ReleaseDate?: { lt: Date };
            ReleaseRadarId?: { in: number[] };
          };
        }) => {
          let count = 0;
          for (let i = radarRows.length - 1; i >= 0; i--) {
            const row = radarRows[i];
            let matches = true;
            if (where.BandKey !== undefined && row.BandKey !== where.BandKey) matches = false;
            if (where.AlbumKey !== undefined && row.AlbumKey !== where.AlbumKey) matches = false;
            if (where.ReleaseDate?.lt !== undefined && !(row.ReleaseDate < where.ReleaseDate.lt)) matches = false;
            if (where.ReleaseRadarId?.in !== undefined && !where.ReleaseRadarId.in.includes(row.ReleaseRadarId)) matches = false;
            if (matches) {
              radarRows.splice(i, 1);
              count++;
            }
          }
          return { count };
        },
      ),
    },
    ignoredGenre: {
      findMany: jest.fn(async () => [...ignoredGenres].sort((a, b) => a.Name.localeCompare(b.Name))),
      findUnique: jest.fn(async ({ where }: { where: { NameKey?: string; IgnoredGenreId?: number } }) => {
        if (where.NameKey !== undefined) {
          return ignoredGenres.find((g) => g.NameKey === where.NameKey) ?? null;
        }
        return ignoredGenres.find((g) => g.IgnoredGenreId === where.IgnoredGenreId) ?? null;
      }),
      create: jest.fn(async ({ data }: { data: { Name: string; NameKey: string } }) => {
        const created: MockIgnoredGenre = {
          IgnoredGenreId: nextGenreId++,
          Name: data.Name,
          NameKey: data.NameKey,
          Created: new Date(),
        };
        ignoredGenres.push(created);
        return created;
      }),
      update: jest.fn(async ({ where, data }: { where: { IgnoredGenreId: number }; data: { Name: string; NameKey: string } }) => {
        const idx = ignoredGenres.findIndex((g) => g.IgnoredGenreId === where.IgnoredGenreId);
        ignoredGenres[idx] = { ...ignoredGenres[idx], ...data };
        return ignoredGenres[idx];
      }),
      delete: jest.fn(async ({ where }: { where: { IgnoredGenreId: number } }) => {
        const idx = ignoredGenres.findIndex((g) => g.IgnoredGenreId === where.IgnoredGenreId);
        return ignoredGenres.splice(idx, 1)[0];
      }),
    },
    releaseRadarSyncState: {
      findUnique: jest.fn(async () => syncState),
      upsert: jest.fn(
        async ({
          create,
          update,
        }: {
          create: { Id: number; LastSyncedAt: Date | null; LastDateAdded: Date | null };
          update: { LastSyncedAt: Date | null; LastDateAdded: Date | null };
        }) => {
          syncState = syncState ? { ...syncState, ...update } : create;
          return syncState;
        },
      ),
    },
  };

  const metalArchives = {
    getUpcomingReleases: jest.fn(),
  };

  const gateway = {
    syncProgress: jest.fn(),
    syncComplete: jest.fn(),
    syncError: jest.fn(),
  };

  const service = new ReleaseRadarService(
    prisma as unknown as PrismaService,
    metalArchives as unknown as MetalArchivesService,
    gateway as unknown as ReleaseRadarGateway,
  );

  return { service, prisma, metalArchives, gateway, radarRows, ignoredGenres, bands, albums };
};

describe('ReleaseRadarService', () => {
  it('filters types, ignored genres, expiry, deduplicates, and removes already-owned albums on sync', async () => {
    const { service, metalArchives, gateway, ignoredGenres, bands, albums, radarRows } = createMockDeps();
    const now = new Date();
    const futureSoon = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
    const futureLater = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000);
    const expired = new Date(now.getTime() - 45 * 24 * 60 * 60 * 1000);

    ignoredGenres.push({ IgnoredGenreId: 1, Name: 'Metalcore', NameKey: 'metalcore', Created: now });
    bands.push({ Name: 'Owned Band', MetalArchiveUrl: 'https://ma/band/1', _count: { Album: 2 } });
    albums.push({ Name: 'Already Have', MetalArchiveUrl: 'https://ma/album/99', Band: { Name: 'Owned Band' } });

    // Pre-existing expired and now-owned rows should be cleaned up
    radarRows.push(
      {
        ReleaseRadarId: 90,
        Band: 'Old Band',
        BandUrl: null,
        Album: 'Expired Album',
        AlbumUrl: null,
        Type: 'Full-length',
        Genre: 'Death Metal',
        ReleaseDate: expired,
        ReleaseDateText: 'Old',
        DateAdded: null,
        BandKey: 'old band',
        AlbumKey: 'expired album',
        Created: now,
      },
      {
        ReleaseRadarId: 91,
        Band: 'Owned Band',
        BandUrl: null,
        Album: 'Already Have',
        AlbumUrl: null,
        Type: 'Full-length',
        Genre: 'Death Metal',
        ReleaseDate: futureSoon,
        ReleaseDateText: 'Soon',
        DateAdded: null,
        BandKey: 'owned band',
        AlbumKey: 'already have',
        Created: now,
      },
    );

    const scraped: UpcomingReleaseRow[] = [
      { band: 'Alpha', album: 'First', type: 'Full-length', genre: 'Death Metal', releaseDate: futureLater, releaseDateText: 'Later', dateAdded: now },
      // Duplicate with different casing
      { band: 'alpha', album: 'FIRST', type: 'Full-length', genre: 'Death Metal', releaseDate: futureLater, releaseDateText: 'Later', dateAdded: now },
      { band: 'Beta', album: 'Second', type: 'EP', genre: 'Black Metal', releaseDate: futureSoon, releaseDateText: 'Soon', dateAdded: now },
      // Disallowed type
      { band: 'Gamma', album: 'Demo Tape', type: 'Demo', genre: 'Black Metal', releaseDate: futureSoon, releaseDateText: 'Soon' },
      // Ignored genre (exact case-insensitive match)
      { band: 'Delta', album: 'Core Album', type: 'Full-length', genre: 'METALCORE', releaseDate: futureSoon, releaseDateText: 'Soon' },
      // Compound genre containing ignored term must NOT be ignored
      { band: 'Zeta', album: 'Hybrid Album', type: 'Full-length', genre: 'Metalcore / Hardcore', releaseDate: futureSoon, releaseDateText: 'Soon' },
      // Expired incoming
      { band: 'Epsilon', album: 'Too Old', type: 'EP', genre: 'Doom Metal', releaseDate: expired, releaseDateText: 'Old' },
      // Already owned incoming
      { band: 'Owned Band', album: 'Already Have', type: 'Full-length', genre: 'Death Metal', releaseDate: futureSoon, releaseDateText: 'Soon' },
    ];

    metalArchives.getUpcomingReleases.mockResolvedValue({
      releases: scraped,
      maxDateAdded: now,
      totalRecords: scraped.length,
      stoppedEarly: false,
    });

    const result = await service.runSync(true);

    expect(result.added).toBe(3);
    expect(result.removedExpired).toBe(1);
    expect(result.removedOwned).toBe(1);
    expect(gateway.syncComplete).toHaveBeenCalledWith(result);
    expect(radarRows.map((r) => r.Band).sort()).toEqual(['Alpha', 'Beta', 'Zeta']);
  });

  it('enriches hasBand/alreadyOwned, supports sorting by every column, and paginates', async () => {
    const { service, bands, albums, radarRows } = createMockDeps();
    const d1 = new Date(Date.UTC(2026, 11, 1));
    const d2 = new Date(Date.UTC(2026, 11, 15));
    const d3 = new Date(Date.UTC(2026, 11, 30));

    bands.push({ Name: 'Band B', MetalArchiveUrl: 'https://ma/band/b', _count: { Album: 1 } });
    albums.push({ Name: 'Album B', MetalArchiveUrl: null, Band: { Name: 'Band B' } });

    radarRows.push(
      {
        ReleaseRadarId: 1,
        Band: 'Band C',
        BandUrl: null,
        Album: 'Zeta',
        AlbumUrl: null,
        Type: 'EP',
        Genre: 'Thrash Metal',
        ReleaseDate: d3,
        ReleaseDateText: 'Dec 30, 2026',
        DateAdded: null,
        BandKey: 'band c',
        AlbumKey: 'zeta',
        Created: d1,
      },
      {
        ReleaseRadarId: 2,
        Band: 'Band B',
        BandUrl: 'https://ma/band/b',
        Album: 'Album B',
        AlbumUrl: null,
        Type: 'Full-length',
        Genre: 'Black Metal',
        ReleaseDate: d1,
        ReleaseDateText: 'Dec 1, 2026',
        DateAdded: null,
        BandKey: 'band b',
        AlbumKey: 'album b',
        Created: d1,
      },
      {
        ReleaseRadarId: 3,
        Band: 'Band A',
        BandUrl: null,
        Album: 'Middle',
        AlbumUrl: null,
        Type: 'Full-length',
        Genre: 'Death Metal',
        ReleaseDate: d2,
        ReleaseDateText: 'Dec 15, 2026',
        DateAdded: null,
        BandKey: 'band a',
        AlbumKey: 'middle',
        Created: d1,
      },
    );

    const page1 = await service.list({ skip: 0, take: 2, sortBy: 'releaseDate', sortDirection: 'asc' });
    expect(page1.total).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.items.map((i) => i.band)).toEqual(['Band B', 'Band A']);
    expect(page1.items[0].hasBand).toBe(true);
    expect(page1.items[0].alreadyOwned).toBe(true);
    expect(page1.items[1].hasBand).toBe(false);

    const byBandDesc = await service.list({ sortBy: 'band', sortDirection: 'desc' });
    expect(byBandDesc.items.map((i) => i.band)).toEqual(['Band C', 'Band B', 'Band A']);

    const byAlbumAsc = await service.list({ sortBy: 'album', sortDirection: 'asc' });
    expect(byAlbumAsc.items.map((i) => i.album)).toEqual(['Album B', 'Middle', 'Zeta']);

    const byHasBandDesc = await service.list({ sortBy: 'hasBand', sortDirection: 'desc' });
    expect(byHasBandDesc.items[0].band).toBe('Band B');

    const byOwnedDesc = await service.list({ sortBy: 'alreadyOwned', sortDirection: 'desc' });
    expect(byOwnedDesc.items[0].band).toBe('Band B');

    const removed = await service.removeAlreadyOwned();
    expect(removed).toEqual({ removed: 1 });
    expect(radarRows.map((r) => r.Band).sort()).toEqual(['Band A', 'Band C']);
  });

  it('supports ignored genre CRUD and validates duplicates / empty names', async () => {
    const { service } = createMockDeps();

    await expect(service.createIgnoredGenre('   ')).rejects.toThrow(BadRequestException);

    const created = await service.createIgnoredGenre('Raw Black Metal');
    expect(created.name).toBe('Raw Black Metal');

    await expect(service.createIgnoredGenre('raw black metal')).rejects.toThrow(ConflictException);

    const updated = await service.updateIgnoredGenre(created.id, 'Symphonic Metal');
    expect(updated.name).toBe('Symphonic Metal');

    await expect(service.updateIgnoredGenre(999, 'Doom')).rejects.toThrow(NotFoundException);

    expect(await service.getIgnoredGenres()).toEqual([{ id: created.id, name: 'Symphonic Metal' }]);

    await service.deleteIgnoredGenre(created.id);
    expect(await service.getIgnoredGenres()).toEqual([]);
  });
});
