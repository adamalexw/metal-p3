import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { MetalP3Media } from '../../modules/metalp3-media';
import { reconcileImportedPlaylists } from './playlist-store';

export const SYNC_SERVER_STORAGE_KEY = 'metalp3:sync-server-url:v1';
const AUTO_SYNC_POLL_MS = 10_000;
const AUTO_SYNC_CHECK_TIMEOUT_MS = 4_000;
const BANNER_DISMISS_MS = 3_500;

export interface QueuedTrackItem {
  id: string;
  type: 'track';
  folder: string;
  filename: string;
  hasLrc: boolean;
  size?: number;
  queuedAt: number;
}

export interface QueuedPlaylistItem {
  id: string;
  type: 'playlist';
  slug: string;
  manifest: {
    version: 1;
    playlistId?: number | string;
    name: string;
    transferredAt: number;
    tracks: { index: number; relativePath: string }[];
  };
  queuedAt: number;
}

export type QueuedTransferItem = QueuedTrackItem | QueuedPlaylistItem;

export interface SyncProgress {
  completed: number;
  total: number;
  currentLabel: string;
}

export interface SyncResult {
  syncedTracks: number;
  syncedPlaylists: number;
  failed: { label: string; error: string }[];
}

export interface SyncState {
  syncing: boolean;
  progress: SyncProgress | null;
  lastResult: SyncResult | null;
}

type SyncListener = (state: SyncState) => void;

let syncState: SyncState = { syncing: false, progress: null, lastResult: null };
let activeSyncPromise: Promise<SyncResult> | null = null;
let clearBannerTimer: ReturnType<typeof setTimeout> | null = null;
const syncListeners = new Set<SyncListener>();

function emitSyncState(next: SyncState): void {
  syncState = next;
  for (const listener of syncListeners) {
    try {
      listener(syncState);
    } catch {
      // ignore listener errors
    }
  }
}

export function getSyncState(): SyncState {
  return syncState;
}

export function subscribeSyncState(listener: SyncListener): () => void {
  syncListeners.add(listener);
  return () => {
    syncListeners.delete(listener);
  };
}

/**
 * Normalize a user-entered PC address (e.g. "100.64.1.2", "my-pc:3333",
 * "http://100.64.1.2:3333/") into a clean base URL without a trailing slash.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.port && parsed.protocol === 'http:') {
      parsed.port = '3333';
    }
    return parsed.origin;
  } catch {
    return withScheme;
  }
}

export async function loadSyncServerUrl(): Promise<string> {
  try {
    return (await AsyncStorage.getItem(SYNC_SERVER_STORAGE_KEY)) ?? '';
  } catch {
    return '';
  }
}

export async function saveSyncServerUrl(raw: string): Promise<string> {
  const normalized = normalizeServerUrl(raw);
  if (normalized) {
    await AsyncStorage.setItem(SYNC_SERVER_STORAGE_KEY, normalized);
  } else {
    await AsyncStorage.removeItem(SYNC_SERVER_STORAGE_KEY);
  }
  return normalized;
}

export async function fetchTransferQueue(
  serverUrl: string,
  options?: { timeoutMs?: number },
): Promise<QueuedTransferItem[]> {
  const baseUrl = normalizeServerUrl(serverUrl);
  if (!baseUrl) {
    throw new Error('Enter your PC Tailscale IP or hostname first.');
  }

  const timeoutMs = options?.timeoutMs;
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller && timeoutMs
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    const res = await fetch(
      `${baseUrl}/api/transfer/queue`,
      controller ? { signal: controller.signal } : undefined,
    );
    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as { items?: QueuedTransferItem[] };
    return Array.isArray(data.items) ? data.items : [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function clearRemoteTransferQueue(serverUrl: string): Promise<void> {
  const baseUrl = normalizeServerUrl(serverUrl);
  if (!baseUrl) return;
  const res = await fetch(`${baseUrl}/api/transfer/queue`, { method: 'DELETE' });
  if (!res.ok) {
    throw new Error(`Failed to clear queue (HTTP ${res.status})`);
  }
}

function lrcFilenameFor(audioFilename: string): string {
  const dot = audioFilename.lastIndexOf('.');
  const stem = dot > 0 ? audioFilename.slice(0, dot) : audioFilename;
  return `${stem}.lrc`;
}

async function runSyncItems(
  baseUrl: string,
  items: QueuedTransferItem[],
  onProgress?: (progress: SyncProgress) => void,
): Promise<SyncResult> {
  const result: SyncResult = {
    syncedTracks: 0,
    syncedPlaylists: 0,
    failed: [],
  };

  if (items.length === 0) {
    return result;
  }

  if (clearBannerTimer) {
    clearTimeout(clearBannerTimer);
    clearBannerTimer = null;
  }

  emitSyncState({
    syncing: true,
    progress: { completed: 0, total: items.length, currentLabel: 'Starting sync…' },
    lastResult: null,
  });

  try {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const label = item.type === 'track' ? item.filename : `Playlist: ${item.manifest.name}`;
      const progress: SyncProgress = { completed: i, total: items.length, currentLabel: label };
      emitSyncState({ syncing: true, progress, lastResult: null });
      onProgress?.(progress);

      try {
        if (item.type === 'track') {
          const fileUrl = `${baseUrl}/api/transfer/file/${encodeURIComponent(item.id)}`;
          await MetalP3Media.downloadToMusicAsync(fileUrl, item.folder, item.filename);

          if (item.hasLrc) {
            const lrcUrl = `${fileUrl}?sidecar=lrc`;
            try {
              await MetalP3Media.saveLrcSidecarAsync(lrcUrl, item.folder, lrcFilenameFor(item.filename));
            } catch (lrcErr) {
              console.warn('sync: failed to download .lrc sidecar', lrcErr);
            }
          }

          await fetch(`${baseUrl}/api/transfer/queue/${encodeURIComponent(item.id)}`, {
            method: 'DELETE',
          });
          result.syncedTracks += 1;
        } else {
          await MetalP3Media.savePlaylistManifestAsync(item.slug, JSON.stringify(item.manifest));
          await fetch(`${baseUrl}/api/transfer/queue/${encodeURIComponent(item.id)}`, {
            method: 'DELETE',
          });
          result.syncedPlaylists += 1;
        }
      } catch (err) {
        result.failed.push({
          label,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const doneProgress: SyncProgress = {
      completed: items.length,
      total: items.length,
      currentLabel: 'Finishing…',
    };
    emitSyncState({ syncing: true, progress: doneProgress, lastResult: null });
    onProgress?.(doneProgress);

    if (result.syncedPlaylists > 0) {
      await reconcileImportedPlaylists();
    }

    const hadWork = result.syncedTracks > 0 || result.syncedPlaylists > 0 || result.failed.length > 0;
    emitSyncState({ syncing: false, progress: null, lastResult: hadWork ? result : null });

    if (hadWork) {
      clearBannerTimer = setTimeout(() => {
        clearBannerTimer = null;
        if (!syncState.syncing) {
          emitSyncState({ syncing: false, progress: null, lastResult: null });
        }
      }, BANNER_DISMISS_MS);
    }

    return result;
  } catch (err) {
    emitSyncState({ syncing: false, progress: null, lastResult: null });
    throw err;
  }
}

export async function syncQueuedItems(
  serverUrl: string,
  onProgress?: (progress: SyncProgress) => void,
): Promise<SyncResult> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const baseUrl = normalizeServerUrl(serverUrl);
  const promise = (async () => {
    const items = await fetchTransferQueue(baseUrl);
    return runSyncItems(baseUrl, items, onProgress);
  })();

  activeSyncPromise = promise;
  try {
    return await promise;
  } finally {
    if (activeSyncPromise === promise) {
      activeSyncPromise = null;
    }
  }
}

/**
 * Silently checks the configured PC server for queued transfers and pulls
 * them in the background. Safe to call on startup, app-foreground, or on a
 * lightweight timer — fails silently when offline or unconfigured.
 */
export async function triggerAutoSync(): Promise<SyncResult | null> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const savedUrl = await loadSyncServerUrl();
  if (!savedUrl) {
    return null;
  }

  const promise = (async (): Promise<SyncResult> => {
    const items = await fetchTransferQueue(savedUrl, { timeoutMs: AUTO_SYNC_CHECK_TIMEOUT_MS });
    if (items.length === 0) {
      return { syncedTracks: 0, syncedPlaylists: 0, failed: [] };
    }
    return runSyncItems(savedUrl, items);
  })();

  activeSyncPromise = promise;
  try {
    return await promise;
  } catch {
    // Offline, Tailscale disconnected, or PC asleep — fail silently.
    return null;
  } finally {
    if (activeSyncPromise === promise) {
      activeSyncPromise = null;
    }
  }
}

/**
 * Starts automatic background sync: runs immediately, whenever the app returns
 * to the foreground, and every 10s while the app is active.
 */
export function startAutoSync(): () => void {
  let intervalId: ReturnType<typeof setInterval> | null = null;

  const startPolling = () => {
    if (intervalId) return;
    intervalId = setInterval(() => {
      void triggerAutoSync();
    }, AUTO_SYNC_POLL_MS);
  };

  const stopPolling = () => {
    if (!intervalId) return;
    clearInterval(intervalId);
    intervalId = null;
  };

  void triggerAutoSync();
  if (AppState.currentState === 'active') {
    startPolling();
  }

  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      void triggerAutoSync();
      startPolling();
    } else {
      stopPolling();
    }
  });

  return () => {
    stopPolling();
    sub.remove();
  };
}

export function _resetSyncForTests(): void {
  syncState = { syncing: false, progress: null, lastResult: null };
  activeSyncPromise = null;
  if (clearBannerTimer) {
    clearTimeout(clearBannerTimer);
    clearBannerTimer = null;
  }
  syncListeners.clear();
}
