export type ReleaseRadarSortField = 'band' | 'album' | 'type' | 'genre' | 'releaseDate' | 'hasBand' | 'alreadyOwned';

export type SortDirection = 'asc' | 'desc';

export interface ReleaseRadarItemDto {
  id: number;
  band: string;
  bandUrl?: string | null;
  album: string;
  albumUrl?: string | null;
  type: string;
  genre: string;
  releaseDate: string;
  releaseDateText: string;
  hasBand: boolean;
  alreadyOwned: boolean;
}

export interface ReleaseRadarQuery {
  skip?: number;
  take?: number;
  sortBy?: ReleaseRadarSortField;
  sortDirection?: SortDirection;
}

export interface ReleaseRadarPageResponse {
  items: ReleaseRadarItemDto[];
  total: number;
  hasMore: boolean;
  lastSyncedAt?: string | null;
  syncing: boolean;
}

export interface IgnoredGenreDto {
  id: number;
  name: string;
}

export interface ReleaseRadarSyncResult {
  added: number;
  updated: number;
  removedExpired: number;
  removedOwned: number;
  removedIgnored: number;
  stoppedEarly: boolean;
  lastSyncedAt: string;
}

export interface ReleaseRadarSyncProgress {
  page: number;
  fetched: number;
  total: number;
}

export interface ReleaseRadarSyncStartResponse {
  started: boolean;
  alreadyRunning: boolean;
}

export const RELEASE_RADAR_SYNC_PROGRESS = 'releaseRadarSyncProgress';
export const RELEASE_RADAR_SYNC_COMPLETE = 'releaseRadarSyncComplete';
export const RELEASE_RADAR_SYNC_ERROR = 'releaseRadarSyncError';
