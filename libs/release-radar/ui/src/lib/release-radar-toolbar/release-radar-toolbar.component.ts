import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { type ReleaseRadarSyncProgress } from '@metal-p3/release-radar/domain';
import { NavToolbarComponent } from '@metal-p3/shared/navigation';

@Component({
  imports: [DatePipe, NavToolbarComponent, MatButtonModule, MatIconModule, MatTooltipModule, MatProgressBarModule],
  selector: 'app-release-radar-toolbar',
  templateUrl: './release-radar-toolbar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'relative block shrink-0',
  },
})
export class ReleaseRadarToolbarComponent {
  readonly total = input(0);
  readonly lastSyncedAt = input<string | null>(null);
  readonly loading = input(false);
  readonly syncing = input(false);
  readonly syncProgress = input<ReleaseRadarSyncProgress | null>(null);

  readonly sync = output<void>();
  readonly forceSync = output<void>();
  readonly removeOwned = output<void>();
  readonly openIgnoredGenres = output<void>();
}
