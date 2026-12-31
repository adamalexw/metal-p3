import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AlbumService } from '@metal-p3/album/data-access';
import { BASE_PATH } from '@metal-p3/album/domain';
import { FileSystemMaintenanceService } from '@metal-p3/maintenance/data-access';
import { ExtraFilesComponent, ExtraFilesToolbarComponent } from '@metal-p3/maintenance/ui';
import { bufferTime, filter, tap } from 'rxjs';

@Component({
  imports: [ExtraFilesToolbarComponent, ExtraFilesComponent],
  selector: 'app-extra-files-shell',
  templateUrl: './extra-files.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExtraFilesShellComponent implements OnInit {
  private readonly service = inject(FileSystemMaintenanceService);
  private readonly albumService = inject(AlbumService);
  private readonly basePath = inject(BASE_PATH);
  private readonly destroyRef = inject(DestroyRef);

  extraFiles = signal<string[]>([]);
  running = signal<boolean>(true);

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.running()) {
        this.service.cancelExtraFiles().subscribe();
      }
    });
  }

  ngOnInit(): void {
    this.updateProgress();
    this.service.getExtraFiles().subscribe();
  }

  updateProgress() {
    this.service
      .extraFilesUpdate()
      .pipe(
        bufferTime(100),
        filter((folders) => folders.length > 0),
        tap((folders: string[]) => {
          this.extraFiles.update((files) => [...files, ...folders]);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();

    this.service
      .extraFilesComplete()
      .pipe(
        tap(() => this.running.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  onOpenFolder(folder: string) {
    this.albumService.openFolder(`${this.basePath}/${folder}`).subscribe();
  }

  onStop() {
    this.running.set(false);
    this.service.cancelExtraFiles().subscribe();
  }
}
