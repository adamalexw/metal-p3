import { CdkVirtualScrollViewport, ScrollingModule, ViewportRuler } from '@angular/cdk/scrolling';
import { Location } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, effect, inject, output, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { AlbumService, AlbumStore } from '@metal-p3/album/data-access';
import { Album, BASE_PATH, TAKE } from '@metal-p3/album/domain';
import { ListItemComponent, ListToolbarComponent } from '@metal-p3/album/ui';
import { AlbumDto, SearchRequest } from '@metal-p3/api-interfaces';
import { CoverStore } from '@metal-p3/cover/data-access';
import { PlayerShellComponent } from '@metal-p3/player';
import { PlayerService, PlayerStore } from '@metal-p3/player/data-access';
import { PlaylistStore } from '@metal-p3/playlist/data-access';
import { NotificationService } from '@metal-p3/shared/feedback';
import { AdbStatusService, ConnectPhoneService } from '@metal-p3/shared/transfer';
import { toChunks } from '@metal-p3/shared/utils';
import { TrackService } from '@metal-p3/track/data-access';
import { Track } from '@metal-p3/track/domain';
import { Observable, debounceTime, distinctUntilChanged, filter, map, take, tap } from 'rxjs';
import { AddAlbumDirective } from './add-album.directive';

@Component({
  imports: [ScrollingModule, ListToolbarComponent, ListItemComponent, PlayerShellComponent, AddAlbumDirective],
  selector: 'app-list',
  templateUrl: './list.component.html',
  styleUrls: ['./list.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full w-full flex-col overflow-hidden',
  },
})
export class ListComponent implements OnInit {
  readonly store = inject(AlbumStore);
  private readonly coverStore = inject(CoverStore);
  private readonly trackService = inject(TrackService);
  private readonly router = inject(Router);
  private readonly playerService = inject(PlayerService);
  private readonly playerStore = inject(PlayerStore);
  private readonly playlistStore = inject(PlaylistStore);
  private readonly notificationService = inject(NotificationService);
  private readonly connectPhoneService = inject(ConnectPhoneService);
  private readonly adbStatusService = inject(AdbStatusService);
  protected readonly transferEnabled = this.adbStatusService.transferEnabled;
  protected readonly wifiConnected = this.adbStatusService.wifiConnected;
  protected readonly deviceConnected = this.adbStatusService.deviceConnected;
  private readonly service = inject(AlbumService);
  private readonly viewportRuler = inject(ViewportRuler);
  private readonly location = inject(Location);
  private readonly take = inject(TAKE);
  private readonly basePath = inject(BASE_PATH);

  albumsLoading = this.store.albumsLoading;
  albumsLoaded = this.store.albumsLoaded;
  albumsLoadError = this.store.albumsLoadError;
  albums = this.store.albums;
  searchRequest = this.store.searchRequest;
  searchRequestFolder = computed(() => this.store.searchRequest()?.folder);
  playlists = this.playlistStore.entities;

  creatingNew = computed(() => this.store.creatingNew?.() ?? false);
  readonly coverMap = this.coverStore.entityMap;
  readonly playerOpen = this.playerStore.showPlayer;

  sideNavOpen = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url !== '/'),
    ),
    { initialValue: this.router.url !== '/' },
  );

  isReleaseRadar = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => this.router.url.startsWith('/release-radar')),
    ),
    { initialValue: this.router.url.startsWith('/release-radar') },
  );

  viewportWidth = toSignal(
    this.viewportRuler.change().pipe(
      debounceTime(150),
      map(() => this.viewportRuler.getViewportSize().width),
      distinctUntilChanged(),
    ),
    { initialValue: this.viewportRuler.getViewportSize().width },
  );

  private readonly columns = computed(() => Math.max(1, Math.floor(this.viewportWidth() / 275)));

  albumsView = computed(() => toChunks(this.albums(), this.columns()));

  itemSize = computed(() => {
    const width = this.viewportWidth();
    const cols = this.columns();
    const cardWidth = width >= 1024 ? 268 : Math.floor((width - 32 - (cols - 1) * 16) / cols);
    const coverSize = Math.max(180, cardWidth - 32);
    // row py-2 (16) + card header (76) + content py-2 (16) + square cover + footer (48)
    return coverSize + 156;
  });

  minBufferPx = computed(() => this.itemSize() * 4);
  maxBufferPx = computed(() => this.itemSize() * 5);

  readonly openAlbum = output<number>();

  private fetchedPage = 0;
  private readonly scrollIndex = signal<number>(0);
  private readonly scrollViewport = viewChild(CdkVirtualScrollViewport);

  constructor() {
    effect(() => {
      const error = this.albumsLoadError();
      if (error) {
        this.notificationService.showError(error, 'Load Albums');
      }
    });

    effect((onCleanup) => {
      const albums = this.albumsView();
      this.scrollIndex(); // tracking dependency

      const timeoutId = setTimeout(() => {
        this.loadVisibleCovers(albums);
      }, 100);

      onCleanup(() => clearTimeout(timeoutId));
    });

    effect(() => {
      this.playerOpen();
      const viewport = this.scrollViewport();
      if (viewport) {
        queueMicrotask(() => viewport.checkViewportSize());
      }
    });
  }

  ngOnInit(): void {
    this.service
      .albumAdded()
      .pipe(tap((album) => this.onAlbumAdded(album)))
      .subscribe();
  }

  private loadVisibleCovers(albums: Album[][]): void {
    const viewport = this.scrollViewport();
    if (!viewport) return;

    const { start, end } = viewport.getRenderedRange();
    const rendered = albums.slice(start, end).flat();
    const coverRequests = rendered
      .filter((a) => {
        const coverState = this.coverMap()[a.id];
        return !a.cover && !coverState?.cover && !coverState?.loading && !coverState?.error;
      })
      .map((a) => ({ id: a.id, folder: a.folder }));

    if (coverRequests.length > 0) {
      this.coverStore.getMany({ requests: coverRequests });
    }
  }

  onDeleteAlbum(id: number) {
    this.store.deleteAlbum(id);
  }

  onTransferAlbum(id: number, folder: string) {
    const tracks$ = this.getTracks(folder);

    tracks$
      .pipe(
        tap((tracks) => {
          tracks?.forEach((track) => this.trackService.transferTrack(track.fullPath).subscribe());
          this.store.setTransferred({ id, transferred: true });
        }),
        take(1),
      )
      .subscribe();
  }

  onPlayAlbum(id: number, folder: string) {
    this.getTracks(folder).subscribe((tracks) => {
      this.playerService.playAlbum(id, tracks);
    });
  }

  onAddToPlaylist(id: number, folder: string) {
    this.getTracks(folder).subscribe((tracks) => {
      this.playerService.addAlbumToPlaylist(id, tracks);
    });
  }

  onSetPlayed(id: number, played: boolean) {
    this.store.setPlayed({ id, played });
  }

  private getTracks(folder: string): Observable<Track[] | undefined> {
    return this.trackService.getTracks(`${this.basePath}/${folder}`).pipe(take(1));
  }

  trackByVirtualFn(index: number): number {
    return index;
  }

  trackByAlbumFn(_index: number, item: Album): number {
    return item.id;
  }

  onAdvancedSearch() {
    this.store.toggleAdvancedSearch();
  }

  onSearch(request: SearchRequest) {
    this.fetchedPage = 0;
    this.store.loadAlbums({ request: { skip: 0, take: 0 }, cancel: true });
    this.scrollIndexChange(0, request, true);

    if (this.sideNavOpen()) {
      setTimeout(() => this.location.back(), 100);
    }
  }

  onAlbumAdded(albumDto: AlbumDto) {
    const album: Album = { ...albumDto };
    this.store.setAlbum(album);
  }

  onFoldersDropped(folders: string[]) {
    folders.forEach((folder) => this.store.addNewAlbum(folder));
  }

  onShowPlaylists() {
    if (!this.playlistStore.loaded()) {
      this.playlistStore.loadPlaylists();
    }
  }

  onloadPlaylist(id: number) {
    this.playlistStore.loadPlaylist(id);
    this.router.navigate(['playlist', id]);
  }

  onCreateNew() {
    this.store.createNew();
  }

  onOpenAlbum(id: number) {
    this.store.viewAlbum(id);
    this.router.navigate(['album', id]);
  }

  onConnectPhone() {
    this.connectPhoneService.showConnectPhone();
  }

  scrollIndexChange(page: number, request: SearchRequest, force: boolean) {
    this.scrollIndex.set(page);

    const viewport = this.scrollViewport();
    if (!force && viewport && viewport.getRenderedRange().end !== viewport.getDataLength()) {
      return;
    }

    if (!force && this.albumsLoading() && this.fetchedPage > 0) {
      return;
    }

    const initialSize = this.take;
    let skip = 0;
    let take = initialSize;

    switch (page) {
      case 0:
        take = initialSize;
        break;
      case 1:
        skip = initialSize;
        break;
      default:
        skip = initialSize + take * (this.fetchedPage - 1);
    }

    this.fetchedPage += 1;
    this.store.loadAlbums({ request: { ...request, take, skip } });
  }
}
