import { ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, input, output, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { NotificationService } from '@metal-p3/shared/feedback';
import { SafePipe } from '@metal-p3/shared/safe-pipe';
import { BLANK_COVER } from '@metal-p3/shared/utils';
import { copyCoverImageToClipboard, ExtractedCover, extractCoverFromDataTransfer, extractCoverFromString, readCoverFromClipboard } from './cover-clipboard.util';
import { CoverDragDirective } from './cover-dnd.directive';

@Component({
  imports: [CoverDragDirective, MatButtonModule, MatIconModule, MatMenuModule, MatProgressSpinnerModule, SafePipe],
  selector: 'app-cover',
  templateUrl: './cover.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CoverComponent {
  private readonly notificationService = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = input(false);
  readonly cover = input<string>();
  readonly coverError = input<string>();
  readonly width = input<number>();
  readonly height = input<number>();
  readonly enableDnd = input(false);

  readonly coverUrl = output<string>();
  readonly coverFile = output<Blob>();

  readonly blankCover = BLANK_COVER;

  readonly canCopyCover = computed(() => {
    const cover = this.cover();
    return Boolean(cover && cover !== this.blankCover && !this.coverError());
  });

  readonly menuPosition = signal({ x: 0, y: 0 });
  readonly pasteOverlayOpen = signal(false);

  private readonly contextMenuTrigger = viewChild<MatMenuTrigger>('contextMenuTrigger');
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private readonly pasteInput = viewChild<ElementRef<HTMLDivElement>>('pasteInput');

  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressTriggered = false;

  constructor() {
    this.destroyRef.onDestroy(() => this.clearLongPress());
  }

  onContextMenu(event: MouseEvent): void {
    if (!this.enableDnd()) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (this.longPressTriggered) {
      this.longPressTriggered = false;
      return;
    }

    this.openContextMenuAt(event.clientX, event.clientY);
  }

  onTouchStart(event: TouchEvent): void {
    if (!this.enableDnd() || event.touches.length !== 1) {
      return;
    }

    this.clearLongPress();
    this.longPressTriggered = false;

    const touch = event.touches[0];
    const x = touch.clientX;
    const y = touch.clientY;

    this.longPressTimer = setTimeout(() => {
      this.longPressTriggered = true;
      this.openContextMenuAt(x, y);
    }, 500);
  }

  clearLongPress(): void {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  async onPasteMenuClick(): Promise<void> {
    const result = await readCoverFromClipboard();

    if (result.status === 'ok') {
      this.emitExtractedCover(result.cover);
      return;
    }

    if (result.status === 'empty') {
      this.notificationService.showInfo('No image or image URL found in clipboard');
      return;
    }

    // Clipboard API is unavailable (e.g. non-HTTPS LAN origin) or permission was denied —
    // open the inline paste box so the native paste event can be used on mobile & desktop.
    this.openPasteOverlay();
  }

  async onCopyMenuClick(): Promise<void> {
    const cover = this.cover();
    if (!cover || !this.canCopyCover()) {
      return;
    }

    const copied = await copyCoverImageToClipboard(cover);
    if (copied) {
      this.notificationService.showComplete('Cover copied to clipboard');
    } else {
      this.notificationService.showError('Clipboard copy requires HTTPS or localhost', 'Copy Cover');
    }
  }

  onChooseImageClick(): void {
    this.fileInput()?.nativeElement.click();
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      this.coverFile.emit(file);
    }
    if (input) {
      input.value = '';
    }
  }

  openPasteOverlay(): void {
    this.pasteOverlayOpen.set(true);
    setTimeout(() => {
      this.pasteInput()?.nativeElement.focus();
    });
  }

  closePasteOverlay(): void {
    this.pasteOverlayOpen.set(false);
  }

  onPasteBoxPaste(event: ClipboardEvent): void {
    event.preventDefault();
    event.stopPropagation();

    const extracted = extractCoverFromDataTransfer(event.clipboardData);
    if (extracted) {
      this.emitExtractedCover(extracted);
      this.closePasteOverlay();
    } else {
      this.notificationService.showInfo('No image or image URL found in pasted content');
    }
  }

  onPasteBoxEnter(event: Event): void {
    event.preventDefault();
    const el = this.pasteInput()?.nativeElement;
    const text = el?.innerText ?? '';
    const extracted = extractCoverFromString(text);
    if (extracted) {
      this.emitExtractedCover(extracted);
      this.closePasteOverlay();
    } else {
      this.notificationService.showInfo('Paste an image or a valid image URL');
    }
  }

  private openContextMenuAt(clientX: number, clientY: number): void {
    this.menuPosition.set({ x: clientX, y: clientY });
    this.contextMenuTrigger()?.openMenu();
  }

  private emitExtractedCover(extracted: ExtractedCover): void {
    if (extracted.kind === 'blob') {
      this.coverFile.emit(extracted.blob);
    } else {
      this.coverUrl.emit(extracted.url);
    }
  }
}
