import { ChangeDetectionStrategy, Component, inject, OnInit } from '@angular/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ReleaseRadarStore } from '@metal-p3/release-radar/data-access';
import { type ReleaseRadarSortField, type SortDirection } from '@metal-p3/release-radar/domain';
import { ReleaseRadarTableComponent, ReleaseRadarToolbarComponent } from '@metal-p3/release-radar/ui';
import { IgnoredGenresShellComponent } from './ignored-genres-shell.component';

@Component({
  imports: [MatDialogModule, ReleaseRadarToolbarComponent, ReleaseRadarTableComponent],
  selector: 'app-release-radar-shell',
  templateUrl: './release-radar-shell.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full w-full flex-col overflow-hidden',
  },
})
export class ReleaseRadarShellComponent implements OnInit {
  protected readonly store = inject(ReleaseRadarStore);
  private readonly dialog = inject(MatDialog);

  ngOnInit(): void {
    this.store.loadFirstPage();
  }

  onSortChange(sort: { sortBy: ReleaseRadarSortField; sortDirection: SortDirection }): void {
    this.store.setSort(sort.sortBy, sort.sortDirection);
  }

  onLoadMore(): void {
    this.store.loadNextPage();
  }

  onSync(): void {
    this.store.sync();
  }

  onForceSync(): void {
    this.store.sync(true);
  }

  onRemoveOwned(): void {
    this.store.removeOwned();
  }

  onOpenIgnoredGenres(): void {
    this.dialog.open(IgnoredGenresShellComponent, {
      width: '560px',
      maxWidth: '95vw',
      maxHeight: '85vh',
    });
  }

  onRemoveItem(id: number): void {
    this.store.removeItem(id);
  }
}
