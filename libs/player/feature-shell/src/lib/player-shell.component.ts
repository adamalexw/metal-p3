import { ApplicationRef, ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Title } from '@angular/platform-browser';
import { CoverComponent } from '@metal-p3/cover/ui';
import { PlayerPersistenceService, PlayerStore } from '@metal-p3/player/data-access';
import { PlaylistItem } from '@metal-p3/player/domain';
import { PlayerControlsComponent } from '@metal-p3/player/ui';
import { PlaylistShellComponent } from '@metal-p3/playlist';
import { PlaylistStore } from '@metal-p3/playlist/data-access';
import { PlaylistComponent } from '@metal-p3/playlist/ui';
import { ArtworkThemeService } from '@metal-p3/shared/utils';
import { TrackService } from '@metal-p3/track/data-access';
import { EMPTY, Subscription, catchError, fromEvent, map, merge, retry, tap, timer } from 'rxjs';

const MAX_RECOVERY_ATTEMPTS = 5;
const STALL_TIMEOUT_MS = 12_000;
const TIME_PERSIST_INTERVAL_SECONDS = 5;

@Component({
  imports: [CoverComponent, MatButtonModule, MatIconModule, PlayerControlsComponent, PlaylistShellComponent, PlaylistComponent],
  selector: 'app-player',
  templateUrl: './player-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerShellComponent {
  private readonly trackService = inject(TrackService);
  private readonly persistence = inject(PlayerPersistenceService);
  private readonly title = inject(Title);
  private readonly destroyRef = inject(DestroyRef);
  private readonly themeService = inject(ArtworkThemeService);
  private readonly elementRef = inject(ElementRef);
  private readonly appRef = inject(ApplicationRef);

  private readonly audio = viewChild.required<ElementRef>('audio');

  protected readonly playerStore = inject(PlayerStore);
  protected readonly playlistStore = inject(PlaylistStore);

  divClass = computed(() => {
    const base = 'relative isolate';
    return this.playerStore.footerMode()
      ? `${base} max-h-[64px]`
      : `${base} flex h-dvh flex-col overflow-hidden lg:h-auto lg:max-h-[calc(100vh-64px)] lg:translate-y-0`;
  });
  subDivClass = computed(() =>
    this.playerStore.footerMode()
      ? ''
      : 'flex-1 min-h-0 flex-col items-center justify-between px-6 pt-2 pb-1 lg:flex-none lg:flex-row lg:items-stretch lg:justify-start lg:p-0',
  );
  toggleIcon = computed(() => (this.playerStore.footerMode() ? 'expand_less' : 'expand_more'));
  coverSize = computed(() =>
    this.playerStore.footerMode()
      ? 'h-16 w-16'
      : 'w-[min(calc(100vw-3rem),calc(100dvh-25rem),420px)] max-w-full rounded-[18px] overflow-hidden shadow-[0_8px_18px_rgba(0,0,0,0.5)] lg:w-[18.5rem] lg:rounded-none lg:shadow-none',
  );

  elapsedTime = signal(0);

  private readonly defaultTitle = this.title.getTitle();
  private readonly isCurrentTrackReady = signal(false);
  private readonly hasRestored = signal(false);

  private currentTrackId: string | undefined;
  private preloadingTrackId: string | undefined;
  private preloadSub: Subscription | undefined;

  private recoveryAttempts = 0;
  private isRecovering = false;
  private lastKnownTime = 0;
  private lastPersistedSecond = -1;
  private pendingSeekTime: number | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  private pendingAutoplayResume = false;
  private removeGestureListeners: (() => void) | null = null;

  constructor() {
    effect(() => {
      const item = this.playerStore.activePlaylistItem();
      if (item?.playing || item?.paused) {
        this.title.setTitle(`${item.artist} - ${item.title}`);
      } else {
        this.title.setTitle(this.defaultTitle);
      }
    });

    effect(() => {
      const cover = this.playerStore.activeItemCover();
      const el = this.elementRef.nativeElement;
      if (cover) {
        this.themeService.applyThemeToElement(el, cover);
      } else {
        this.themeService.clearTheme(el);
      }
    });

    // Load & play active track when it changes
    effect(() => {
      if (!this.hasRestored()) {
        return;
      }

      const item = this.playerStore.activePlaylistItem();
      if (!item) {
        if (this.currentTrackId !== undefined) {
          this.currentTrackId = undefined;
          this.cancelPreload();
          this.stopAudio();
        }
        return;
      }

      if (!item.playing) {
        return;
      }

      // If we are reordering tracks or already loaded this track (e.g. synchronously in ended/restore), keep playing
      if (item.id === this.currentTrackId) {
        return;
      }

      untracked(() => this.loadAndPlayTrack(item));
    });

    // Preload the next track in the playlist once the current track is playing/ready
    effect(() => {
      if (!this.hasRestored()) {
        return;
      }

      this.playerStore.activePlaylistItem();
      this.playerStore.nextPlaylistItem();
      this.isCurrentTrackReady();

      untracked(() => this.syncNextTrackPreload());
    });

    // Persist playback state whenever playlist/active track/play state/layout changes
    effect(() => {
      if (!this.hasRestored()) {
        return;
      }

      const playlist = this.playerStore.playlist();
      this.playerStore.activeTrack();
      this.playerStore.footerMode();
      const activeItem = this.playerStore.activePlaylistItem();
      const playing = activeItem?.playing;
      void activeItem?.paused;

      untracked(() => {
        if (!playlist.length) {
          this.persistence.clear();
          return;
        }
        this.persistState(undefined, Boolean(playing));
      });
    });

    this.setupMediaSession();

    this.destroyRef.onDestroy(() => {
      this.cancelPreload();
      this.clearRecoveryTimers();
      this.clearAutoplayGestureListeners();
    });

    afterNextRender(() => {
      this.listenToAudioEvents();
      this.listenToLifecycleEvents();
      this.restorePersistedState();
      this.hasRestored.set(true);
    });
  }

  /**
   * Wire the browser MediaSession API so the hardware media keys (play/pause,
   * next, previous) drive the player even when the window doesn't have focus —
   * Chromium/Edge deliver these to the page in the background. As a bonus it
   * surfaces the current track in the OS media overlay / lock screen.
   *
   * Only the dedicated transport keys are bound; no letter chords are claimed.
   */
  private setupMediaSession(): void {
    if (!('mediaSession' in navigator)) {
      return;
    }

    const mediaSession = navigator.mediaSession;

    mediaSession.setActionHandler('play', () => this.onPlay());
    mediaSession.setActionHandler('pause', () => this.onPause());
    mediaSession.setActionHandler('nexttrack', () => this.onNext());
    mediaSession.setActionHandler('previoustrack', () => this.onMediaPrevious());
    try {
      mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
          this.onSeekTo(details.seekTime);
        }
      });
    } catch {
      // Ignore on browsers that do not support seekto
    }

    effect(() => {
      this.playerStore.activePlaylistItem();
      this.playerStore.activeItemCover();
      untracked(() => this.syncMediaSession());
    });

    this.destroyRef.onDestroy(() => {
      (['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'] as const).forEach((action) => {
        try {
          mediaSession.setActionHandler(action, null);
        } catch {
          // Ignore unsupported actions
        }
      });
      mediaSession.metadata = null;
      mediaSession.playbackState = 'none';
    });
  }

  private syncMediaSession(): void {
    if (!('mediaSession' in navigator)) {
      return;
    }

    const mediaSession = navigator.mediaSession;
    const item = this.playerStore.activePlaylistItem();
    const cover = this.playerStore.activeItemCover();

    if (!item) {
      mediaSession.metadata = null;
      mediaSession.playbackState = 'none';
      return;
    }

    if (typeof MediaMetadata !== 'undefined') {
      mediaSession.metadata = new MediaMetadata({
        title: item.title ?? '',
        artist: item.artist ?? '',
        album: item.album ?? '',
        artwork: cover ? [{ src: cover }] : [],
      });
    }
    mediaSession.playbackState = item.playing ? 'playing' : item.paused ? 'paused' : 'none';

    if (this.hasRestored() && typeof mediaSession.setPositionState === 'function') {
      const audioEl = this.audioElement;
      const duration = audioEl.duration;
      const position = audioEl.currentTime;
      if (Number.isFinite(duration) && duration > 0 && Number.isFinite(position) && position >= 0) {
        try {
          mediaSession.setPositionState({
            duration,
            playbackRate: audioEl.playbackRate || 1,
            position: Math.min(position, duration),
          });
        } catch {
          // Ignore invalid position state on browsers with partial support
        }
      }
    }
  }

  /**
   * Mirrors the on-screen previous button: restart the current track if we're
   * more than 5s in (or already on the first track), otherwise step back.
   */
  private onMediaPrevious(): void {
    if (this.audioElement.currentTime > 5 || this.playerStore.isFirstItemPlaying()) {
      this.onSeekTo(0);
    } else {
      this.onPrevious();
    }
  }

  onPlayItem(id: string) {
    this.clearAutoplayGestureListeners();
    this.playerStore.play(id);
    const active = this.playerStore.activePlaylistItem();
    if (active && active.id !== this.currentTrackId && this.hasRestored()) {
      this.loadAndPlayTrack(active);
    }
  }

  private syncNextTrackPreload(forceReady = false): void {
    const activeItem = this.playerStore.activePlaylistItem();
    const nextItem = this.playerStore.nextPlaylistItem();
    const ready = forceReady || this.isCurrentTrackReady();

    const keepIds: string[] = [];
    if (activeItem) keepIds.push(activeItem.id);
    if (nextItem) keepIds.push(nextItem.id);
    this.playerStore.revokeUnusedBlobUrls(keepIds);

    if (!activeItem || !nextItem || !nextItem.fullPath || !ready) {
      if (this.preloadingTrackId && this.preloadingTrackId !== nextItem?.id) {
        this.cancelPreload();
      }
      return;
    }

    if (nextItem.url || this.preloadingTrackId === nextItem.id) {
      return;
    }

    this.preloadTrack(nextItem);
  }

  private loadAndPlayTrack(
    item: PlaylistItem,
    options?: { startTime?: number; autoPlay?: boolean; allowGestureFallback?: boolean },
  ): void {
    this.clearRecoveryTimers();
    this.clearAutoplayGestureListeners();
    this.recoveryAttempts = 0;
    this.isRecovering = false;

    if (this.preloadingTrackId === item.id) {
      this.cancelPreload();
    }

    this.currentTrackId = item.id;

    const startTime = options?.startTime && options.startTime > 0 ? options.startTime : 0;
    this.pendingSeekTime = startTime > 0 ? startTime : null;
    this.lastKnownTime = startTime;
    this.lastPersistedSecond = Math.floor(startTime);
    this.elapsedTime.set(Math.floor(startTime));

    if (item.url) {
      this.isCurrentTrackReady.set(true);
      this.audioElement.src = item.url;
      // Trigger next-track preload directly (not via Angular effect, which pauses when the screen is locked)
      this.syncNextTrackPreload(true);
    } else if (item.fullPath) {
      this.isCurrentTrackReady.set(false);
      this.audioElement.src = this.trackService.getPlayTrackUrl(item.fullPath);
    } else {
      return;
    }

    this.syncMediaSession();
    this.persistState(startTime, options?.autoPlay !== false);

    if (options?.autoPlay !== false) {
      this.playAudio(options?.allowGestureFallback ?? false);
    }
  }

  private playAudio(allowGestureFallback = false): void {
    const playPromise = this.audioElement.play();
    if (!playPromise || typeof playPromise.catch !== 'function') {
      return;
    }

    playPromise.catch((error: unknown) => {
      const name = (error as { name?: string })?.name;
      if (name === 'AbortError') {
        return;
      }

      if (name === 'NotAllowedError') {
        if (allowGestureFallback) {
          this.registerAutoplayResumeOnGesture();
        }
        this.playerStore.pause();
        return;
      }

      const activeItem = this.playerStore.activePlaylistItem();
      if (activeItem?.playing) {
        this.scheduleRecovery(activeItem);
      }
    });
  }

  private preloadTrack(item: PlaylistItem): void {
    if (!item.fullPath) return;

    this.cancelPreload();
    this.preloadingTrackId = item.id;

    this.preloadSub = this.trackService
      .playTrack(item.fullPath)
      .pipe(
        retry({
          count: 3,
          delay: (_, retryCount) => timer(Math.min(2000 * retryCount, 10_000)),
        }),
        map((blob) => URL.createObjectURL(blob)),
        catchError(() => {
          if (this.preloadingTrackId === item.id) {
            this.preloadingTrackId = undefined;
          }
          return EMPTY;
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((url) => {
        if (this.preloadingTrackId === item.id) {
          this.preloadingTrackId = undefined;
        }

        const stillActiveOrNext =
          this.playerStore.activeTrack() === item.id || this.playerStore.nextPlaylistItem()?.id === item.id;
        const exists = Boolean(this.playerStore.entityMap()[item.id]);

        if (!exists || !stillActiveOrNext) {
          URL.revokeObjectURL(url);
          return;
        }

        this.playerStore.updateItem({ id: item.id, changes: { url, error: undefined } });
      });
  }

  private cancelPreload(): void {
    this.preloadSub?.unsubscribe();
    this.preloadSub = undefined;
    this.preloadingTrackId = undefined;
  }

  private listenToAudioEvents() {
    const audioEl = this.audioElement;

    fromEvent(audioEl, 'ended')
      .pipe(
        tap(() => {
          this.clearRecoveryTimers();
          this.isRecovering = false;
          const playlist = this.playerStore.playlist();
          const currentIndex = this.playerStore.activeItemIndex();

          if (playlist.length === 1) {
            this.onSeekTo(0);
            this.lastKnownTime = 0;
            this.elapsedTime.set(0);
            this.playerStore.pause();
            return;
          }

          if (currentIndex === playlist.length - 1) {
            const firstItem = playlist[0];
            this.playerStore.play(firstItem.id);
            this.onSeekTo(0);
            this.lastKnownTime = 0;
            this.elapsedTime.set(0);
            this.onPause();
            return;
          }

          if (currentIndex >= 0 && currentIndex < playlist.length - 1) {
            const nextTrack = playlist[currentIndex + 1];
            this.playerStore.play(nextTrack.id);
            // Start the next track synchronously inside `ended` so mobile browsers keep the audio session alive
            const resolvedNext = this.playerStore.entityMap()[nextTrack.id] ?? nextTrack;
            this.loadAndPlayTrack(resolvedNext);
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    fromEvent(audioEl, 'timeupdate')
      .pipe(
        tap(() => {
          const currentTime = audioEl.currentTime;
          if (!this.isRecovering && currentTime > 0) {
            this.lastKnownTime = currentTime;
          }

          const wholeSeconds = Math.floor(currentTime);
          this.elapsedTime.set(wholeSeconds);

          if (this.stallTimer && currentTime > 0) {
            this.clearStallTimer();
          }

          if (Math.abs(wholeSeconds - this.lastPersistedSecond) >= TIME_PERSIST_INTERVAL_SECONDS) {
            this.lastPersistedSecond = wholeSeconds;
            this.persistState(currentTime);
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    fromEvent(audioEl, 'loadedmetadata')
      .pipe(
        tap(() => {
          if (this.pendingSeekTime !== null) {
            const duration = audioEl.duration;
            const target = Number.isFinite(duration) && duration > 0 ? Math.min(this.pendingSeekTime, Math.max(0, duration - 0.5)) : this.pendingSeekTime;
            audioEl.currentTime = target;
            this.pendingSeekTime = null;
          }
          this.syncMediaSession();
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    fromEvent(audioEl, 'playing')
      .pipe(
        tap(() => {
          this.isRecovering = false;
          this.recoveryAttempts = 0;
          this.clearRecoveryTimers();
          this.isCurrentTrackReady.set(true);

          const activeItem = this.playerStore.activePlaylistItem();
          if (activeItem?.error) {
            this.playerStore.updateItem({ id: activeItem.id, changes: { error: undefined } });
          }

          // Run directly on DOM event so preloading & MediaSession work while the phone screen is locked
          this.syncNextTrackPreload(true);
          this.syncMediaSession();
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    fromEvent(audioEl, 'canplaythrough')
      .pipe(
        tap(() => {
          this.isCurrentTrackReady.set(true);
          this.syncNextTrackPreload(true);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    merge(fromEvent(audioEl, 'waiting'), fromEvent(audioEl, 'stalled'))
      .pipe(
        tap(() => {
          const activeItem = this.playerStore.activePlaylistItem();
          if (!activeItem?.playing || audioEl.ended) {
            return;
          }
          this.armStallWatchdog(activeItem);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    fromEvent(audioEl, 'error')
      .pipe(
        tap(() => {
          if (!audioEl.getAttribute('src')) {
            return;
          }
          const activeItem = this.playerStore.activePlaylistItem();
          if (!activeItem?.playing) {
            return;
          }
          this.scheduleRecovery(activeItem);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  private listenToLifecycleEvents(): void {
    fromEvent(window, 'online')
      .pipe(
        tap(() => {
          const activeItem = this.playerStore.activePlaylistItem();
          if (!activeItem?.playing) {
            return;
          }
          const audioEl = this.audioElement;
          if (this.isRecovering || audioEl.error || audioEl.paused || audioEl.readyState < 3) {
            this.clearRecoveryTimers();
            this.recoveryAttempts = 0;
            this.recoverPlayback();
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    merge(fromEvent(window, 'pagehide'), fromEvent(window, 'beforeunload'))
      .pipe(
        tap(() => this.persistState()),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    fromEvent(document, 'visibilitychange')
      .pipe(
        tap(() => {
          if (document.visibilityState === 'hidden') {
            this.persistState();
            return;
          }

          if (document.visibilityState === 'visible') {
            const activeItem = this.playerStore.activePlaylistItem();
            if (activeItem?.playing) {
              const audioEl = this.audioElement;
              if (audioEl.error || this.isRecovering) {
                this.clearRecoveryTimers();
                this.recoveryAttempts = 0;
                this.recoverPlayback();
              } else if (audioEl.paused && !audioEl.ended) {
                this.playAudio();
              }
              this.syncNextTrackPreload();
            }
          }
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  private armStallWatchdog(item: PlaylistItem): void {
    if (this.stallTimer) {
      return;
    }

    const stalledAtTime = this.audioElement.currentTime;
    this.stallTimer = setTimeout(() => {
      this.stallTimer = null;
      const activeItem = this.playerStore.activePlaylistItem();
      if (!activeItem || activeItem.id !== item.id || !activeItem.playing || this.audioElement.ended) {
        return;
      }

      if (Math.abs(this.audioElement.currentTime - stalledAtTime) < 0.25) {
        this.scheduleRecovery(activeItem, true);
      }
    }, STALL_TIMEOUT_MS);
  }

  private scheduleRecovery(item: PlaylistItem, immediate = false): void {
    if (this.retryTimer) {
      return;
    }

    if (this.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
      this.isRecovering = false;
      this.playerStore.updateItem({
        id: item.id,
        changes: { error: 'Playback interrupted. Tap play to retry.' },
      });
      this.playerStore.pause();
      return;
    }

    this.recoveryAttempts += 1;
    this.isRecovering = true;

    const delayMs = immediate ? 0 : Math.min(1000 * Math.pow(2, this.recoveryAttempts - 1), 15_000);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.recoverPlayback();
    }, delayMs);
  }

  private recoverPlayback(): void {
    const activeItem = this.playerStore.activePlaylistItem();
    if (!activeItem?.playing || !activeItem.fullPath) {
      this.isRecovering = false;
      return;
    }

    const resumeTime = Math.max(this.audioElement.currentTime || 0, this.lastKnownTime);
    this.pendingSeekTime = resumeTime > 0 ? resumeTime : null;

    // Force a fresh HTTP Range stream connection (also recovers if a mobile blob URL was evicted)
    const freshUrl = this.trackService.getPlayTrackUrl(activeItem.fullPath, Date.now());
    this.audioElement.src = freshUrl;
    this.audioElement.load();
    this.playAudio();
  }

  private clearStallTimer(): void {
    if (this.stallTimer) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private clearRecoveryTimers(): void {
    this.clearStallTimer();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private restorePersistedState(): void {
    if (this.playerStore.playlistSize() > 0) {
      return;
    }

    const saved = this.persistence.load();
    if (!saved || !saved.playlist.length) {
      return;
    }

    this.playerStore.restore({
      items: saved.playlist,
      activeTrack: saved.activeTrack,
      footerMode: saved.footerMode,
      playing: saved.wasPlaying,
    });

    if (typeof saved.volume === 'number') {
      this.audioElement.volume = saved.volume;
    }

    const activeItem = this.playerStore.activePlaylistItem();
    if (!activeItem) {
      return;
    }

    this.loadAndPlayTrack(activeItem, {
      startTime: saved.currentTime,
      autoPlay: saved.wasPlaying,
      allowGestureFallback: true,
    });
  }

  private persistState(overrideCurrentTime?: number, overridePlaying?: boolean): void {
    if (!this.hasRestored()) {
      return;
    }

    const playlist = this.playerStore.playlist();
    if (!playlist.length) {
      this.persistence.clear();
      return;
    }

    const activeItem = this.playerStore.activePlaylistItem();
    const audioEl = this.audioElement;
    const currentTime =
      overrideCurrentTime ?? (this.isRecovering ? this.lastKnownTime : Math.max(audioEl.currentTime || 0, this.lastKnownTime));

    this.persistence.save({
      playlist,
      activeTrack: this.playerStore.activeTrack(),
      wasPlaying: (overridePlaying ?? Boolean(activeItem?.playing)) || this.pendingAutoplayResume,
      currentTime,
      footerMode: this.playerStore.footerMode(),
      volume: audioEl.volume,
    });
  }

  private registerAutoplayResumeOnGesture(): void {
    if (this.pendingAutoplayResume) {
      return;
    }

    this.pendingAutoplayResume = true;

    const resumeHandler = () => {
      if (!this.pendingAutoplayResume) {
        return;
      }
      this.clearAutoplayGestureListeners();
      this.onPlay();
    };

    window.addEventListener('click', resumeHandler);
    window.addEventListener('keydown', resumeHandler);

    this.removeGestureListeners = () => {
      window.removeEventListener('click', resumeHandler);
      window.removeEventListener('keydown', resumeHandler);
    };
  }

  private clearAutoplayGestureListeners(): void {
    this.pendingAutoplayResume = false;
    this.removeGestureListeners?.();
    this.removeGestureListeners = null;
  }

  private get audioElement() {
    return this.audio().nativeElement as HTMLAudioElement;
  }

  onPlay() {
    this.clearAutoplayGestureListeners();
    const item = this.playerStore.activePlaylistItem();
    if (!item) return;

    this.playerStore.play(item.id);

    // If the audio element has no src or previously errored out, reload at last known time
    if (!this.audioElement.getAttribute('src') || this.audioElement.error) {
      this.loadAndPlayTrack(item, { startTime: this.lastKnownTime, autoPlay: true });
      return;
    }

    this.playAudio();
  }

  onPause() {
    this.clearAutoplayGestureListeners();
    this.clearRecoveryTimers();
    this.isRecovering = false;
    this.playerStore.pause();
    this.audioElement.pause();
    this.syncMediaSession();
    this.persistState(this.audioElement.currentTime, false);
  }

  onPrevious() {
    this.clearAutoplayGestureListeners();
    this.playerStore.playPrevious();
    const active = this.playerStore.activePlaylistItem();
    if (active && active.id !== this.currentTrackId && this.hasRestored()) {
      this.loadAndPlayTrack(active);
    }
  }

  onNext() {
    this.clearAutoplayGestureListeners();
    this.playerStore.playNext();
    const active = this.playerStore.activePlaylistItem();
    if (active && active.id !== this.currentTrackId && this.hasRestored()) {
      this.loadAndPlayTrack(active);
    }
  }

  onSeekTo(value: number) {
    this.lastKnownTime = value;
    this.audioElement.currentTime = value;
    this.elapsedTime.set(Math.floor(value));
    this.syncMediaSession();
    this.persistState(value);
  }

  onRemove(id: string) {
    const item = this.playerStore.playlist().find((i) => i.id === id);
    if (item?.playlistItemId) {
      this.playlistStore.removeBackendItem(item.playlistItemId);
    }
    this.playerStore.remove(id);
  }

  onVolume(value: number) {
    this.audioElement.volume = value < 0 ? 0 : value;
    this.persistState();
  }

  onToogleView() {
    if ('startViewTransition' in document) {
      (document as any).startViewTransition(() => {
        this.playerStore.toggleView();
        this.appRef.tick();
      });
    } else {
      this.playerStore.toggleView();
    }
  }

  onReorder(playlist: PlaylistItem[]) {
    this.playerStore.updateItems(playlist.map((item, index) => ({ id: item.id, changes: { index } })));
  }

  private stopAudio() {
    this.clearRecoveryTimers();
    this.clearAutoplayGestureListeners();
    this.isRecovering = false;
    this.isCurrentTrackReady.set(false);
    this.lastKnownTime = 0;
    this.lastPersistedSecond = -1;
    this.pendingSeekTime = null;
    this.audioElement.pause();
    this.audioElement.removeAttribute('src');
    this.audioElement.load();
    this.elapsedTime.set(0);
  }

  onClearPlaylist() {
    this.cancelPreload();
    this.stopAudio();
    this.playerStore.clear();
    this.playlistStore.clearActive();
    this.persistence.clear();
  }

  onClosePlaylist() {
    this.onClearPlaylist();
    this.playerStore.close();
  }

  onTogglePlaylist() {
    this.playerStore.togglePlaylist();
  }
}
