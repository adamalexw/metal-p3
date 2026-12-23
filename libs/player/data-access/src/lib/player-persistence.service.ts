import { Injectable } from '@angular/core';
import { PlaylistItem } from '@metal-p3/player/domain';

export interface PersistedPlayerState {
  version: 1;
  playlist: PlaylistItem[];
  activeTrack: string | undefined;
  wasPlaying: boolean;
  currentTime: number;
  footerMode: boolean;
  volume: number;
  savedAt: number;
}

const STORAGE_KEY = 'metal-p3:player-state';

@Injectable({
  providedIn: 'root',
})
export class PlayerPersistenceService {
  save(state: Omit<PersistedPlayerState, 'version' | 'savedAt'>): void {
    if (!state.playlist.length) {
      this.clear();
      return;
    }

    const sanitizedPlaylist: PlaylistItem[] = state.playlist.map((item) => {
      const sanitized: PlaylistItem = { ...item };
      if (typeof sanitized.url === 'string' && sanitized.url.startsWith('blob:')) {
        delete sanitized.url;
      }
      if (typeof sanitized.cover === 'string' && sanitized.cover.startsWith('blob:')) {
        delete sanitized.cover;
      }
      delete sanitized.error;
      delete sanitized.playing;
      delete sanitized.paused;
      return sanitized;
    });

    const payload: PersistedPlayerState = {
      version: 1,
      playlist: sanitizedPlaylist,
      activeTrack: state.activeTrack,
      wasPlaying: state.wasPlaying,
      currentTime: Number.isFinite(state.currentTime) && state.currentTime > 0 ? state.currentTime : 0,
      footerMode: state.footerMode,
      volume: Number.isFinite(state.volume) ? Math.min(1, Math.max(0, state.volume)) : 1,
      savedAt: Date.now(),
    };

    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-browsing errors
    }
  }

  load(): PersistedPlayerState | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return null;
      }

      const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;
      if (parsed?.version !== 1 || !Array.isArray(parsed.playlist) || parsed.playlist.length === 0) {
        return null;
      }

      return {
        version: 1,
        playlist: parsed.playlist,
        activeTrack: typeof parsed.activeTrack === 'string' ? parsed.activeTrack : undefined,
        wasPlaying: Boolean(parsed.wasPlaying),
        currentTime: typeof parsed.currentTime === 'number' && Number.isFinite(parsed.currentTime) && parsed.currentTime > 0 ? parsed.currentTime : 0,
        footerMode: typeof parsed.footerMode === 'boolean' ? parsed.footerMode : true,
        volume: typeof parsed.volume === 'number' && Number.isFinite(parsed.volume) ? Math.min(1, Math.max(0, parsed.volume)) : 1,
        savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
      };
    } catch {
      return null;
    }
  }

  clear(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}
