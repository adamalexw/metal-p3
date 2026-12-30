import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatListModule } from '@angular/material/list';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { type IgnoredGenreDto } from '@metal-p3/release-radar/domain';
import { NavToolbarComponent } from '@metal-p3/shared/navigation';

@Component({
  imports: [
    FormsModule,
    NavToolbarComponent,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatListModule,
    MatProgressBarModule,
    MatTooltipModule,
  ],
  selector: 'app-ignored-genres',
  templateUrl: './ignored-genres.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex h-full w-full flex-col overflow-hidden',
  },
})
export class IgnoredGenresComponent {
  readonly genres = input<IgnoredGenreDto[]>([]);
  readonly loading = input(false);
  readonly inDialog = input(false);

  readonly addGenre = output<string>();
  readonly updateGenre = output<{ id: number; name: string }>();
  readonly deleteGenre = output<number>();
  readonly closeDialog = output<void>();

  protected readonly newGenre = signal('');
  protected readonly editingId = signal<number | null>(null);
  protected readonly editingName = signal('');

  onAdd(): void {
    const trimmed = this.newGenre().trim();
    if (!trimmed) {
      return;
    }
    this.addGenre.emit(trimmed);
    this.newGenre.set('');
  }

  onStartEdit(genre: IgnoredGenreDto): void {
    this.editingId.set(genre.id);
    this.editingName.set(genre.name);
  }

  onCancelEdit(): void {
    this.editingId.set(null);
    this.editingName.set('');
  }

  onSaveEdit(id: number): void {
    const trimmed = this.editingName().trim();
    if (!trimmed) {
      return;
    }
    this.updateGenre.emit({ id, name: trimmed });
    this.editingId.set(null);
    this.editingName.set('');
  }
}
