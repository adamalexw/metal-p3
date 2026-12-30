import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSortModule, type Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  type ReleaseRadarItemDto,
  type ReleaseRadarSortField,
  type SortDirection,
} from '@metal-p3/release-radar/domain';

@Component({
  imports: [
    MatTableModule,
    MatSortModule,
    MatButtonModule,
    MatIconModule,
    MatMenuModule,
    MatTooltipModule,
    MatProgressSpinnerModule,
  ],
  selector: 'app-release-radar-table',
  templateUrl: './release-radar-table.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex min-h-0 flex-1 flex-col overflow-hidden',
  },
})
export class ReleaseRadarTableComponent {
  readonly items = input<ReleaseRadarItemDto[]>([]);
  readonly loading = input(false);
  readonly loadingMore = input(false);
  readonly hasMore = input(false);
  readonly sortBy = input<ReleaseRadarSortField>('releaseDate');
  readonly sortDirection = input<SortDirection>('asc');

  readonly sortChange = output<{ sortBy: ReleaseRadarSortField; sortDirection: SortDirection }>();
  readonly loadMore = output<void>();
  readonly removeItem = output<number>();

  readonly displayedColumns: string[] = [
    'band',
    'album',
    'type',
    'genre',
    'releaseDate',
    'hasBand',
    'alreadyOwned',
    'actions',
  ];

  trackById(_index: number, item: ReleaseRadarItemDto): number {
    return item.id;
  }

  getMetalAreaSearchUrl(row: ReleaseRadarItemDto): string {
    const keywords = encodeURIComponent(`${row.band} ${row.album}`.trim());
    return `https://metalarea.org/forum/index.php?act=Search&CODE=01&keywords=${keywords}&forums=all&search_in=titles&result_type=topics`;
  }

  onSortChange(sort: Sort): void {
    const field = (sort.active || 'releaseDate') as ReleaseRadarSortField;
    const direction: SortDirection = sort.direction === 'desc' ? 'desc' : 'asc';
    this.sortChange.emit({ sortBy: field, sortDirection: direction });
  }

  onScroll(event: Event): void {
    if (!this.hasMore() || this.loading() || this.loadingMore()) {
      return;
    }

    const el = event.target as HTMLElement;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 200) {
      this.loadMore.emit();
    }
  }
}
