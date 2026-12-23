import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, input, linkedSignal, output } from '@angular/core';
import { applyEach, form, required } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterModule } from '@angular/router';
import { Album, AlbumDetailsForm, AlbumForm } from '@metal-p3/album/domain';
import { BandDto, BandProps, MetalArchivesAlbumTrack, MetalArchivesUrl, TrackBase } from '@metal-p3/api-interfaces';
import { CoverComponent } from '@metal-p3/cover/ui';
import { NotificationService } from '@metal-p3/shared/feedback';
import { ArtworkThemeService } from '@metal-p3/shared/utils';
import { Track } from '@metal-p3/track/domain';
import { TracksComponent, TracksToolbarComponent } from '@metal-p3/track/ui';
import { WA_WINDOW } from '@ng-web-apis/common';
import { take } from 'rxjs';
import { AlbumFormComponent } from '../album-form/album-form.component';
import { AlbumToolbarComponent } from '../album-toolbar/album-toolbar.component';
import { BandIdentifyComponent } from './band-identify.component';

@Component({
  imports: [
    AlbumFormComponent,
    AlbumToolbarComponent,
    CoverComponent,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatProgressBarModule,
    RouterModule,
    TracksComponent,
    TracksToolbarComponent,
  ],
  selector: 'app-album',
  templateUrl: './album.component.html',
  host: {
    class: 'relative block h-screen lg:overflow-hidden',
  },
  styles: [
    `
      :host {
        --mat-sys-surface-variant: rgba(255, 255, 255, 0.08);
        --mat-sys-surface-container-highest: rgba(255, 255, 255, 0.08);
        --mdc-filled-text-field-container-color: rgba(255, 255, 255, 0.08);
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AlbumComponent {
  private readonly windowRef = inject(WA_WINDOW);
  private readonly notificationService = inject(NotificationService);
  private readonly dialog = inject(MatDialog);
  private readonly themeService = inject(ArtworkThemeService);
  private readonly document = inject(DOCUMENT);
  private readonly elementRef = inject(ElementRef);

  readonly album = input.required<Album>();
  readonly albumDuration = input(0);
  readonly albumSaving = input(false);
  readonly bandProps = input<BandProps>();
  readonly cover = input<string>();
  readonly coverError = input<string>();
  readonly coverLoading = input(false);
  readonly findingUrl = input(false);
  readonly gettingBandProps = input(false);
  readonly gettingMaTracks = input(false);
  readonly lyricsLoading = input(false);
  readonly maTracks = input<MetalArchivesAlbumTrack[]>([]);
  readonly maUrls = input<MetalArchivesUrl>();
  readonly renamingFolder = input(false);
  readonly renamingFolderError = input<string>();
  readonly trackRenaming = input(false);
  readonly trackRenamingProgress = input(0);
  readonly trackSavingProgress = input(0);
  readonly trackTransferring = input(false);
  readonly transferEnabled = input(true);
  readonly trackTransferringProgress = input(0);
  readonly tracks = input<Track[]>([]);
  readonly tracksError = input<string>();
  readonly tracksLoading = input(false);

  readonly save = output<{
    album: Album;
    tracks: TrackBase[];
    previousBandId?: number;
  }>();

  readonly saveTrack = output<{
    album: Album;
    track: TrackBase;
  }>();

  readonly coverUrl = output<string>();
  readonly coverFile = output<Blob>();

  readonly imageSearchFromMa = output<string>();

  readonly findUrl = output<{
    artist: string;
    album: string;
  }>();

  readonly getMaTracks = output<string>();

  readonly refreshAlbum = output<void>();

  readonly lyrics = output<void>();
  readonly trackNumbers = output();

  readonly renameTracks = output<Track[]>();

  readonly renameFolder = output<{
    src: string;
    artist: string;
    album: string;
  }>();

  readonly openFolder = output<string>();

  readonly lyricsPriority = output<void>();

  readonly refreshTracks = output<string>();

  readonly findBandProps = output<string>();

  readonly findCountry = output<{
    id: number;
    url: string;
  }>();

  readonly transferAlbum = output<number[]>();

  readonly transferTrack = output<number>();
  readonly playAlbum = output<void>();
  readonly addAlbumToPlaylist = output<void>();

  readonly playTrack = output<Track>();

  readonly addTrackToPlaylist = output<Track>();

  readonly deleteTrack = output<Track>();

  readonly deleteAlbum = output<void>();

  readonly albumId = computed(() => this.album()?.id ?? 0);
  readonly albumUrl = computed(() => this.model().details.albumUrl);

  protected readonly model = linkedSignal<
    {
      album: Album;
      tracks: Track[];
      maUrls: MetalArchivesUrl | undefined;
      bandProps: BandProps | undefined;
    },
    AlbumForm
  >({
    source: () => ({
      album: this.album(),
      tracks: this.tracks() ?? [],
      maUrls: this.maUrls(),
      bandProps: this.bandProps(),
    }),
    computation: (source, previous) => {
      if (previous && source.album?.saving) {
        return previous.value;
      }

      const { album, tracks, maUrls, bandProps } = source;

      const mapTracks = (trackList: Track[]) =>
        trackList.map((track) => ({
          id: track.id,
          trackNumber: track.trackNumber,
          title: track.title,
          duration: track.duration ?? 0,
          bitrate: track.bitrate ?? 0,
          lyrics: track.lyrics ?? '',
          syncedLyrics: track.syncedLyrics ?? '',
          file: track.file,
          folder: track.folder,
          fullPath: track.fullPath,
        }));

      if (previous && previous.source.album?.id === source.album?.id) {
        return {
          ...previous.value,
          details: {
            ...previous.value.details,
            genre: bandProps?.genre ? bandProps.genre : previous.value.details.genre,
            country: bandProps?.country ? bandProps.country : previous.value.details.country,
            artistUrl: maUrls?.artistUrl ? maUrls.artistUrl : previous.value.details.artistUrl,
            albumUrl: maUrls?.albumUrl ? maUrls.albumUrl : previous.value.details.albumUrl,
          },
          tracks: source.tracks !== previous.source.tracks ? mapTracks(source.tracks) : previous.value.tracks,
        };
      }

      return {
        details: {
          artist: album?.artist ?? '',
          album: album?.album ?? '',
          year: album?.year ?? 0,
          genre: bandProps ? (bandProps.genre ?? '') : (album?.genre ?? ''),
          country: bandProps ? (bandProps.country ?? '') : (album?.country ?? ''),
          played: album?.played ?? false,
          artistUrl: maUrls ? (maUrls.artistUrl ?? '') : (album?.artistUrl ?? ''),
          albumUrl: maUrls ? (maUrls.albumUrl ?? '') : (album?.albumUrl ?? ''),
          ignore: album?.ignore ?? false,
          transferred: album?.transferred ?? false,
          hasLyrics: album?.hasLyrics ?? false,
          dateCreated: album?.dateCreated ?? '',
        },
        tracks: mapTracks(tracks),
      };
    },
  });

  protected readonly form = form(this.model, (path) => {
    required(path.details.artist);
    required(path.details.album);
    required(path.details.year);
    required(path.details.genre);
    required(path.details.country);
    applyEach(path.tracks, (track) => {
      required(track.trackNumber);
      required(track.title);
    });
  });

  private updateDetails(patch: Partial<AlbumDetailsForm>): void {
    this.model.update((m) => ({ ...m, details: { ...m.details, ...patch } }));
  }

  constructor() {
    effect((onCleanup) => {
      const coverUrl = this.cover() ?? this.album()?.cover;
      const el = this.elementRef.nativeElement;
      if (coverUrl) {
        this.themeService.applyThemeToElement(el, coverUrl).then(hex => {
          if (hex) this.document.body.style.setProperty('--album-sys-primary', hex);
        });
      } else {
        this.themeService.clearTheme(el);
        this.document.body.style.removeProperty('--album-sys-primary');
      }

      onCleanup(() => {
        this.themeService.clearTheme(el);
        this.document.body.style.removeProperty('--album-sys-primary');
      });
    });

    effect(() => {
      const renamingFolderError = this.renamingFolderError();

      if (renamingFolderError) {
        this.notificationService.showError(renamingFolderError, 'Rename Folder');
      }
    });
  }

  onSave(bandId?: number): void {
    const currentAlbum = this.album();
    if (!currentAlbum) {
      return;
    }

    const { folder, fullPath } = currentAlbum;
    const album = this.model().details;

    const previousBandId = bandId !== undefined && bandId !== currentAlbum.bandId ? currentAlbum.bandId : undefined;

    this.save.emit({
      album: {
        ...album,
        id: this.albumId(),
        folder,
        fullPath,
        bandId: bandId ?? currentAlbum.bandId ?? 0,
        cover: this.cover() ?? '',
      },
      tracks: this.getTracks(),
      previousBandId,
    });
  }

  onSaveTrackLyrics(track: TrackBase): void {
    const currentAlbum = this.album();
    if (!currentAlbum) {
      return;
    }

    const { folder, fullPath } = currentAlbum;
    const album = this.model().details;

    this.saveTrack.emit({
      album: {
        ...album,
        id: this.albumId(),
        folder,
        fullPath,
        bandId: currentAlbum.bandId ?? 0,
        cover: '',
      },
      track,
    });
  }

  onImageSearch() {
    const { artist, album, albumUrl } = this.model().details;
    if (albumUrl) {
      this.imageSearchFromMa.emit(albumUrl);
    } else {
      this.openGoogleSearch(artist, album);
    }
  }

  openGoogleSearch(artist: string, album: string) {
    this.openLink(encodeURI(`https://google.com/images?q=${artist} ${album}`));
  }

  onFindUrl() {
    const { artist, album } = this.model().details;

    if (artist && album) {
      this.findUrl.emit({ artist, album });
    }
  }

  onRenameTracks() {
    const tracks = this.getTracks();

    if (tracks.length) {
      this.renameTracks.emit(tracks);
    }
  }

  onTrackNumbers() {
    this.trackNumbers.emit();
  }

  onMaTracks() {
    const url = this.albumUrl();
    if (url) {
      this.getMaTracks.emit(url);
    }
  }

  onLyrics() {
    // Albums without a metal-archives url still get lyrics via LrcLib using the local tracks.
    this.lyrics.emit();
  }

  onRenameFolder() {
    const { artist, album } = this.model().details;

    if (artist && album) {
      this.renameFolder.emit({ src: this.album()?.fullPath || '', artist, album });
    }
  }

  openLink(url: string) {
    this.windowRef.open(url, '_blank');
  }

  getBandProps(url: string) {
    this.findBandProps.emit(url);
  }

  onIdentifyBand(): void {
    const artistName = this.model().details.artist;
    if (!artistName) return;

    this.dialog
      .open<BandIdentifyComponent, { name: string; bandId: number | undefined }, BandDto>(BandIdentifyComponent, {
        width: '600px',
        data: { name: artistName, bandId: this.album()?.bandId },
      })
      .afterClosed()
      .pipe(take(1))
      .subscribe((band) => {
        if (band) {
          this.updateDetails({ country: band.country ?? '', genre: band.genre ?? '' });
          this.onSave(band.id);
        }
      });
  }

  onTransferAlbum() {
    const tracks = this.tracks();
    if (tracks?.length) {
      const transferTracks = tracks.map((track) => track.id);
      this.transferAlbum.emit(transferTracks);
    }

    this.updateDetails({ transferred: true });
    this.setPlayed();
  }

  onTransferTrack(trackId: number) {
    this.transferTrack.emit(trackId);
  }

  onPlayAlbum() {
    this.playAlbum.emit();
    this.setPlayed();
  }

  onAddAlbumToPlaylist() {
    this.addAlbumToPlaylist.emit();
    this.setPlayed();
  }

  private setPlayed() {
    this.updateDetails({ played: true });
  }

  private getTracks(): TrackBase[] {
    return this.model().tracks;
  }
}
