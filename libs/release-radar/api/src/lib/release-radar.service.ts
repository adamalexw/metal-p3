import {
  type IgnoredGenreDto,
  type ReleaseRadarItemDto,
  type ReleaseRadarPageResponse,
  type ReleaseRadarQuery,
  type ReleaseRadarSortField,
  type ReleaseRadarSyncResult,
  type SortDirection,
} from '@metal-p3/release-radar/domain';
import { PrismaService } from '@metal-p3/shared/database';
import { MetalArchivesService, type UpcomingReleaseRow } from '@metal-p3/shared/metal-archives';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ReleaseRadarGateway } from './release-radar-gateway.service';

const ALLOWED_TYPES = new Set(['full-length', 'ep']);
const DAY_MS = 24 * 60 * 60 * 1000;
const VALID_SORT_FIELDS = new Set<ReleaseRadarSortField>([
  'band',
  'album',
  'type',
  'genre',
  'releaseDate',
  'hasBand',
  'alreadyOwned',
]);

interface LibraryLookup {
  ownedBandKeys: Set<string>;
  ownedBandUrls: Set<string>;
  ownedAlbumKeys: Set<string>;
  ownedAlbumUrls: Set<string>;
}

const normalizeKey = (value: string): string => value.trim().toLowerCase();
const normalizeUrl = (value?: string | null): string => (value ?? '').trim().toLowerCase().replace(/\/+$/, '');
const makeAlbumKey = (bandKey: string, albumKey: string): string => `${bandKey}::${albumKey}`;

@Injectable()
export class ReleaseRadarService {
  private readonly logger = new Logger(ReleaseRadarService.name);
  private syncing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly metalArchivesService: MetalArchivesService,
    private readonly gateway: ReleaseRadarGateway,
  ) {}

  isSyncing(): boolean {
    return this.syncing;
  }

  private async getLibraryLookup(): Promise<LibraryLookup> {
    const [bands, albums] = await Promise.all([
      this.prisma.band.findMany({
        select: {
          Name: true,
          MetalArchiveUrl: true,
          _count: { select: { Album: true } },
        },
      }),
      this.prisma.album.findMany({
        select: {
          Name: true,
          MetalArchiveUrl: true,
          Band: { select: { Name: true } },
        },
      }),
    ]);

    const ownedBandKeys = new Set<string>();
    const ownedBandUrls = new Set<string>();
    for (const band of bands) {
      if (band._count.Album > 0) {
        ownedBandKeys.add(normalizeKey(band.Name));
        const url = normalizeUrl(band.MetalArchiveUrl);
        if (url) {
          ownedBandUrls.add(url);
        }
      }
    }

    const ownedAlbumKeys = new Set<string>();
    const ownedAlbumUrls = new Set<string>();
    for (const album of albums) {
      if (album.Band?.Name && album.Name) {
        ownedAlbumKeys.add(makeAlbumKey(normalizeKey(album.Band.Name), normalizeKey(album.Name)));
      }
      const url = normalizeUrl(album.MetalArchiveUrl);
      if (url) {
        ownedAlbumUrls.add(url);
      }
    }

    return { ownedBandKeys, ownedBandUrls, ownedAlbumKeys, ownedAlbumUrls };
  }

  private isIgnoredGenre(genre: string, ignoredKeys: Set<string>): boolean {
    if (!ignoredKeys.size || !genre) {
      return false;
    }
    return ignoredKeys.has(normalizeKey(genre));
  }

  private isBandOwned(bandKey: string, bandUrl: string | null | undefined, lookup: LibraryLookup): boolean {
    if (lookup.ownedBandKeys.has(bandKey)) {
      return true;
    }
    const url = normalizeUrl(bandUrl);
    return !!url && lookup.ownedBandUrls.has(url);
  }

  private isAlbumOwned(
    bandKey: string,
    albumKey: string,
    albumUrl: string | null | undefined,
    lookup: LibraryLookup,
  ): boolean {
    if (lookup.ownedAlbumKeys.has(makeAlbumKey(bandKey, albumKey))) {
      return true;
    }
    const url = normalizeUrl(albumUrl);
    return !!url && lookup.ownedAlbumUrls.has(url);
  }

  async list(query: ReleaseRadarQuery): Promise<ReleaseRadarPageResponse> {
    const rawSkip = Number(query.skip ?? 0);
    const rawTake = Number(query.take ?? 50);
    const skip = Number.isFinite(rawSkip) && rawSkip >= 0 ? Math.floor(rawSkip) : 0;
    const take = Number.isFinite(rawTake) && rawTake > 0 ? Math.min(Math.floor(rawTake), 200) : 50;
    const sortBy: ReleaseRadarSortField =
      query.sortBy && VALID_SORT_FIELDS.has(query.sortBy) ? query.sortBy : 'releaseDate';
    const sortDirection: SortDirection = query.sortDirection === 'desc' ? 'desc' : 'asc';

    const [ignoredGenres, syncState, lookup, rows] = await Promise.all([
      this.prisma.ignoredGenre.findMany({ select: { NameKey: true } }),
      this.prisma.releaseRadarSyncState.findUnique({ where: { Id: 1 } }),
      this.getLibraryLookup(),
      this.prisma.releaseRadar.findMany(),
    ]);

    const ignoredKeys = new Set(ignoredGenres.map((g) => g.NameKey));

    const items: ReleaseRadarItemDto[] = rows
      .filter((row) => !this.isIgnoredGenre(row.Genre, ignoredKeys))
      .map((row) => ({
        id: row.ReleaseRadarId,
        band: row.Band,
        bandUrl: row.BandUrl,
        album: row.Album,
        albumUrl: row.AlbumUrl,
        type: row.Type,
        genre: row.Genre,
        releaseDate: row.ReleaseDate.toISOString(),
        releaseDateText: row.ReleaseDateText,
        hasBand: this.isBandOwned(row.BandKey, row.BandUrl, lookup),
        alreadyOwned: this.isAlbumOwned(row.BandKey, row.AlbumKey, row.AlbumUrl, lookup),
      }));

    const dir = sortDirection === 'desc' ? -1 : 1;
    items.sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'band':
          cmp = a.band.localeCompare(b.band, undefined, { sensitivity: 'base' });
          break;
        case 'album':
          cmp = a.album.localeCompare(b.album, undefined, { sensitivity: 'base' });
          break;
        case 'type':
          cmp = a.type.localeCompare(b.type, undefined, { sensitivity: 'base' });
          break;
        case 'genre':
          cmp = a.genre.localeCompare(b.genre, undefined, { sensitivity: 'base' });
          break;
        case 'hasBand':
          cmp = Number(a.hasBand) - Number(b.hasBand);
          break;
        case 'alreadyOwned':
          cmp = Number(a.alreadyOwned) - Number(b.alreadyOwned);
          break;
        case 'releaseDate':
        default:
          cmp = new Date(a.releaseDate).getTime() - new Date(b.releaseDate).getTime();
          break;
      }

      if (cmp !== 0) {
        return cmp * dir;
      }

      const dateTie = new Date(a.releaseDate).getTime() - new Date(b.releaseDate).getTime();
      if (dateTie !== 0) {
        return dateTie;
      }
      return a.band.localeCompare(b.band, undefined, { sensitivity: 'base' });
    });

    const total = items.length;
    const paged = items.slice(skip, skip + take);

    return {
      items: paged,
      total,
      hasMore: skip + paged.length < total,
      lastSyncedAt: syncState?.LastSyncedAt?.toISOString() ?? null,
      syncing: this.syncing,
    };
  }

  triggerSync(forceFull = false): { started: boolean; alreadyRunning: boolean } {
    if (this.syncing) {
      return { started: false, alreadyRunning: true };
    }

    void this.runSync(forceFull).catch((error) => {
      this.logger.error(`Release Radar sync failed: ${error}`);
    });

    return { started: true, alreadyRunning: false };
  }

  async runSync(forceFull = false): Promise<ReleaseRadarSyncResult> {
    if (this.syncing) {
      throw new ConflictException('Release Radar sync is already running');
    }

    this.syncing = true;
    try {
      const existingState = await this.prisma.releaseRadarSyncState.findUnique({ where: { Id: 1 } });
      const stopBeforeDateAdded =
        !forceFull && existingState?.LastDateAdded
          ? new Date(existingState.LastDateAdded.getTime() - DAY_MS)
          : undefined;

      const scraped = await this.metalArchivesService.getUpcomingReleases({
        stopBeforeDateAdded,
        onPage: (progress) => this.gateway.syncProgress(progress),
      });

      const [ignoredGenres, lookup] = await Promise.all([
        this.prisma.ignoredGenre.findMany({ select: { NameKey: true } }),
        this.getLibraryLookup(),
      ]);
      const ignoredKeys = new Set(ignoredGenres.map((g) => g.NameKey));

      const oneMonthAgo = new Date();
      oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);

      // Deduplicate incoming rows by normalized band + album key
      const deduped = new Map<string, { row: UpcomingReleaseRow; bandKey: string; albumKey: string }>();
      for (const row of scraped.releases) {
        if (!ALLOWED_TYPES.has(normalizeKey(row.type))) {
          continue;
        }
        const bandKey = normalizeKey(row.band);
        const albumKey = normalizeKey(row.album);
        if (!bandKey || !albumKey) {
          continue;
        }
        const key = makeAlbumKey(bandKey, albumKey);
        if (!deduped.has(key)) {
          deduped.set(key, { row, bandKey, albumKey });
        }
      }

      let added = 0;
      let updated = 0;
      let removedOwned = 0;
      let removedIgnored = 0;

      for (const { row, bandKey, albumKey } of deduped.values()) {
        if (row.releaseDate < oneMonthAgo) {
          continue;
        }

        if (this.isIgnoredGenre(row.genre, ignoredKeys)) {
          continue;
        }

        if (this.isAlbumOwned(bandKey, albumKey, row.albumUrl, lookup)) {
          const deleted = await this.prisma.releaseRadar.deleteMany({
            where: { BandKey: bandKey, AlbumKey: albumKey },
          });
          removedOwned += deleted.count;
          continue;
        }

        const existing = await this.prisma.releaseRadar.findUnique({
          where: { BandKey_AlbumKey: { BandKey: bandKey, AlbumKey: albumKey } },
        });

        await this.prisma.releaseRadar.upsert({
          where: { BandKey_AlbumKey: { BandKey: bandKey, AlbumKey: albumKey } },
          create: {
            Band: row.band,
            BandUrl: row.bandUrl ?? null,
            Album: row.album,
            AlbumUrl: row.albumUrl ?? null,
            Type: row.type,
            Genre: row.genre,
            ReleaseDate: row.releaseDate,
            ReleaseDateText: row.releaseDateText,
            DateAdded: row.dateAdded ?? null,
            BandKey: bandKey,
            AlbumKey: albumKey,
          },
          update: {
            Band: row.band,
            BandUrl: row.bandUrl ?? null,
            Album: row.album,
            AlbumUrl: row.albumUrl ?? null,
            Type: row.type,
            Genre: row.genre,
            ReleaseDate: row.releaseDate,
            ReleaseDateText: row.releaseDateText,
            DateAdded: row.dateAdded ?? null,
          },
        });

        if (existing) {
          updated += 1;
        } else {
          added += 1;
        }
      }

      // Cleanup pass on persisted rows
      const expiredResult = await this.prisma.releaseRadar.deleteMany({
        where: { ReleaseDate: { lt: oneMonthAgo } },
      });
      const removedExpired = expiredResult.count;

      const remaining = await this.prisma.releaseRadar.findMany();
      const ownedIds: number[] = [];
      const ignoredIds: number[] = [];

      for (const row of remaining) {
        if (this.isAlbumOwned(row.BandKey, row.AlbumKey, row.AlbumUrl, lookup)) {
          ownedIds.push(row.ReleaseRadarId);
        } else if (this.isIgnoredGenre(row.Genre, ignoredKeys)) {
          ignoredIds.push(row.ReleaseRadarId);
        }
      }

      if (ownedIds.length > 0) {
        const res = await this.prisma.releaseRadar.deleteMany({
          where: { ReleaseRadarId: { in: ownedIds } },
        });
        removedOwned += res.count;
      }

      if (ignoredIds.length > 0) {
        const res = await this.prisma.releaseRadar.deleteMany({
          where: { ReleaseRadarId: { in: ignoredIds } },
        });
        removedIgnored += res.count;
      }

      const lastSyncedAt = new Date();
      let nextLastDateAdded = existingState?.LastDateAdded ?? null;
      if (scraped.maxDateAdded && (!nextLastDateAdded || scraped.maxDateAdded > nextLastDateAdded)) {
        nextLastDateAdded = scraped.maxDateAdded;
      }

      await this.prisma.releaseRadarSyncState.upsert({
        where: { Id: 1 },
        create: {
          Id: 1,
          LastSyncedAt: lastSyncedAt,
          LastDateAdded: nextLastDateAdded,
        },
        update: {
          LastSyncedAt: lastSyncedAt,
          LastDateAdded: nextLastDateAdded,
        },
      });

      const result: ReleaseRadarSyncResult = {
        added,
        updated,
        removedExpired,
        removedOwned,
        removedIgnored,
        stoppedEarly: scraped.stoppedEarly,
        lastSyncedAt: lastSyncedAt.toISOString(),
      };

      this.gateway.syncComplete(result);
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`Release Radar sync error: ${message}`);
      this.gateway.syncError(message);
      throw error;
    } finally {
      this.syncing = false;
    }
  }

  async deleteOne(id: number): Promise<void> {
    await this.prisma.releaseRadar.delete({ where: { ReleaseRadarId: id } });
  }

  async removeAlreadyOwned(): Promise<{ removed: number }> {
    const [lookup, rows] = await Promise.all([this.getLibraryLookup(), this.prisma.releaseRadar.findMany()]);
    const ownedIds = rows
      .filter((row) => this.isAlbumOwned(row.BandKey, row.AlbumKey, row.AlbumUrl, lookup))
      .map((row) => row.ReleaseRadarId);

    if (!ownedIds.length) {
      return { removed: 0 };
    }

    const res = await this.prisma.releaseRadar.deleteMany({
      where: { ReleaseRadarId: { in: ownedIds } },
    });
    return { removed: res.count };
  }

  async getIgnoredGenres(): Promise<IgnoredGenreDto[]> {
    const rows = await this.prisma.ignoredGenre.findMany({ orderBy: { Name: 'asc' } });
    return rows.map((row) => ({ id: row.IgnoredGenreId, name: row.Name }));
  }

  async createIgnoredGenre(name: string): Promise<IgnoredGenreDto> {
    const trimmed = (name ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException('Genre name is required');
    }
    const nameKey = normalizeKey(trimmed);

    const existing = await this.prisma.ignoredGenre.findUnique({ where: { NameKey: nameKey } });
    if (existing) {
      throw new ConflictException(`Genre "${trimmed}" is already ignored`);
    }

    const created = await this.prisma.ignoredGenre.create({
      data: { Name: trimmed, NameKey: nameKey },
    });
    return { id: created.IgnoredGenreId, name: created.Name };
  }

  async updateIgnoredGenre(id: number, name: string): Promise<IgnoredGenreDto> {
    const trimmed = (name ?? '').trim();
    if (!trimmed) {
      throw new BadRequestException('Genre name is required');
    }
    const nameKey = normalizeKey(trimmed);

    const current = await this.prisma.ignoredGenre.findUnique({ where: { IgnoredGenreId: id } });
    if (!current) {
      throw new NotFoundException(`Ignored genre ${id} not found`);
    }

    const conflict = await this.prisma.ignoredGenre.findUnique({ where: { NameKey: nameKey } });
    if (conflict && conflict.IgnoredGenreId !== id) {
      throw new ConflictException(`Genre "${trimmed}" is already ignored`);
    }

    const updated = await this.prisma.ignoredGenre.update({
      where: { IgnoredGenreId: id },
      data: { Name: trimmed, NameKey: nameKey },
    });
    return { id: updated.IgnoredGenreId, name: updated.Name };
  }

  async deleteIgnoredGenre(id: number): Promise<void> {
    await this.prisma.ignoredGenre.delete({ where: { IgnoredGenreId: id } });
  }
}
