import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { ReleaseRadarStore } from '@metal-p3/release-radar/data-access';
import { IgnoredGenresComponent } from '@metal-p3/release-radar/ui';

@Component({
  imports: [IgnoredGenresComponent],
  selector: 'app-ignored-genres-shell',
  templateUrl: './ignored-genres-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full w-full flex-col overflow-hidden',
  },
})
export class IgnoredGenresShellComponent implements OnInit {
  protected readonly store = inject(ReleaseRadarStore);
  private readonly dialogRef = inject<MatDialogRef<IgnoredGenresShellComponent>>(MatDialogRef, { optional: true });

  protected readonly inDialog = Boolean(this.dialogRef);

  ngOnInit(): void {
    this.store.loadIgnoredGenres();
  }

  onAdd(name: string): void {
    this.store.addIgnoredGenre(name);
  }

  onUpdate(event: { id: number; name: string }): void {
    this.store.updateIgnoredGenre(event);
  }

  onDelete(id: number): void {
    this.store.deleteIgnoredGenre(id);
  }

  onClose(): void {
    this.dialogRef?.close();
  }
}
