import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { CdkTableModule } from '@angular/cdk/table';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';
import { PlaylistItem } from '@metal-p3/player/domain';

import { CoverComponent } from '@metal-p3/cover/ui';
import { TimePipe } from '@metal-p3/track/util';

@Component({
  imports: [CdkTableModule, DragDropModule, ScrollingModule, MatTableModule, MatIconModule, CoverComponent, TimePipe],
  selector: 'app-playlist',
  templateUrl: './playlist.component.html',
  styleUrls: ['./playlist.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaylistComponent {
  readonly playlist = input<PlaylistItem[]>([]);
  readonly currentItem = input<PlaylistItem>();

  readonly playItem = output<string>();
  readonly resumeItem = output<void>();
  readonly pauseItem = output<void>();
  readonly reorder = output<PlaylistItem[]>();
  readonly removeItem = output<string>();
  readonly clearPlaylist = output<void>();
  readonly hide = output<void>();

  displayedColumns = ['action', 'trackNumber', 'title', 'artist', 'duration'];

  trackById(_index: number, item: PlaylistItem): string {
    return item.id;
  }

  onTrackClick(item: PlaylistItem): void {
    if (item.playing) {
      return;
    }

    if (this.currentItem()?.id === item.id) {
      this.resumeItem.emit();
      return;
    }

    this.playItem.emit(item.id);
  }

  onMobileRowClick(item: PlaylistItem): void {
    if (item.playing) {
      this.pauseItem.emit();
      return;
    }

    if (this.currentItem()?.id === item.id) {
      this.resumeItem.emit();
      return;
    }

    this.playItem.emit(item.id);
    this.hide.emit();
  }

  onClearQueue(): void {
    this.clearPlaylist.emit();
    this.hide.emit();
  }

  drop(event: CdkDragDrop<unknown>) {
    const playlist = this.playlist();

    if (playlist && event.previousIndex !== event.currentIndex) {
      const newOrder = [...playlist];
      moveItemInArray(newOrder, event.previousIndex, event.currentIndex);
      this.reorder.emit(newOrder);
    }
  }
}
