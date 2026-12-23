import { FileSystemService } from '@metal-p3/shared/file-system';
import { Injectable } from '@nestjs/common';
import { existsSync, readFileSync, statSync, writeFileSync } from 'fs';
import { nanoid } from 'nanoid';
import { tmpdir } from 'os';
import { basename, dirname, extname, join } from 'path';
import { PlaylistManifest } from './adb.service';

export interface QueuedTrackItem {
  id: string;
  type: 'track';
  folder: string;
  filename: string;
  fullPath: string;
  hasLrc: boolean;
  lrcPath?: string;
  size?: number;
  queuedAt: number;
}

export interface QueuedPlaylistItem {
  id: string;
  type: 'playlist';
  slug: string;
  manifest: PlaylistManifest;
  queuedAt: number;
}

export type QueuedTransferItem = QueuedTrackItem | QueuedPlaylistItem;

export type PublicQueuedTransferItem =
  | Omit<QueuedTrackItem, 'fullPath' | 'lrcPath'>
  | QueuedPlaylistItem;

@Injectable()
export class TransferQueueService {
  private readonly storePath: string;
  private items: QueuedTransferItem[] = [];

  constructor(private readonly fileSystemService: FileSystemService) {
    this.storePath = process.env['TRANSFER_QUEUE_PATH'] || join(tmpdir(), 'metal-p3-transfer-queue.json');
    this.items = this.load();
  }

  enqueueTrack(fullPath: string): QueuedTrackItem {
    const folder = this.fileSystemService.getParentFoler(fullPath);
    const filename = this.fileSystemService.getFilename(fullPath);
    const lrcStem = basename(fullPath, extname(fullPath));
    const lrcCandidate = join(dirname(fullPath), `${lrcStem}.lrc`);
    const hasLrc = existsSync(lrcCandidate);

    let size: number | undefined;
    try {
      size = statSync(fullPath).size;
    } catch {
      size = undefined;
    }

    const item: QueuedTrackItem = {
      id: nanoid(12),
      type: 'track',
      folder,
      filename,
      fullPath,
      hasLrc,
      ...(hasLrc ? { lrcPath: lrcCandidate } : {}),
      ...(size !== undefined ? { size } : {}),
      queuedAt: Date.now(),
    };

    this.items = [...this.items.filter((existing) => !(existing.type === 'track' && existing.fullPath === fullPath)), item];
    this.persist();
    return item;
  }

  enqueuePlaylist(manifest: PlaylistManifest): QueuedPlaylistItem {
    const slug = this.slugify(manifest.name);
    if (!slug) {
      throw new Error('Playlist name produced an empty slug');
    }

    const item: QueuedPlaylistItem = {
      id: nanoid(12),
      type: 'playlist',
      slug,
      manifest,
      queuedAt: Date.now(),
    };

    this.items = [...this.items.filter((existing) => !(existing.type === 'playlist' && existing.slug === slug)), item];
    this.persist();
    return item;
  }

  getQueue(): PublicQueuedTransferItem[] {
    const tracks = this.items
      .filter((item): item is QueuedTrackItem => item.type === 'track')
      .sort((a, b) => a.queuedAt - b.queuedAt)
      .map(({ fullPath: _fp, lrcPath: _lp, ...rest }) => rest);

    const playlists = this.items
      .filter((item): item is QueuedPlaylistItem => item.type === 'playlist')
      .sort((a, b) => a.queuedAt - b.queuedAt);

    return [...tracks, ...playlists];
  }

  getItem(id: string): QueuedTransferItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  getCount(): number {
    return this.items.length;
  }

  acknowledge(id: string): boolean {
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length === before) {
      return false;
    }
    this.persist();
    return true;
  }

  clear(): void {
    this.items = [];
    this.persist();
  }

  private slugify(name: string): string {
    return name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private load(): QueuedTransferItem[] {
    try {
      if (!existsSync(this.storePath)) {
        return [];
      }
      const parsed: unknown = JSON.parse(readFileSync(this.storePath, 'utf8'));
      return Array.isArray(parsed) ? (parsed as QueuedTransferItem[]) : [];
    } catch {
      return [];
    }
  }

  private persist(): void {
    try {
      writeFileSync(this.storePath, JSON.stringify(this.items), 'utf8');
    } catch (err) {
      console.warn('Failed to persist transfer queue:', err instanceof Error ? err.message : err);
    }
  }
}
