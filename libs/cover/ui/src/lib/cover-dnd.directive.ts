import { Directive, HostListener, input, output } from '@angular/core';
import { extractCoverFromDataTransfer } from './cover-clipboard.util';

@Directive({
  standalone: true,
  selector: '[appCoverDnd]',
  host: {
    '[class]': 'coverClass',
  },
})
export class CoverDragDirective {
  readonly enableDnd = input(true);
  readonly coverUrl = output<string>();
  readonly coverFile = output<Blob>();

  coverClass = '';

  @HostListener('dragover', ['$event']) public onDragOver(evt: DragEvent) {
    if (this.enableDnd()) {
      evt.preventDefault();
      evt.stopPropagation();
      this.coverClass = 'opacity-25';
    }
  }

  @HostListener('dragleave') public onDragLeave() {
    this.coverClass = '';
  }

  @HostListener('drop', ['$event']) public onDrop(evt: DragEvent) {
    if (this.enableDnd()) {
      evt.preventDefault();
      evt.stopPropagation();

      this.coverClass = '';

      const extracted = extractCoverFromDataTransfer(evt.dataTransfer);
      if (extracted?.kind === 'blob') {
        this.coverFile.emit(extracted.blob);
      } else if (extracted?.kind === 'url') {
        this.coverUrl.emit(extracted.url);
      }
    }
  }

  @HostListener('document:paste', ['$event']) public onDocumentPaste(evt: ClipboardEvent) {
    if (!this.enableDnd() || this.isEditableTarget(evt.target)) {
      return;
    }

    const extracted = extractCoverFromDataTransfer(evt.clipboardData);
    if (!extracted) {
      return;
    }

    evt.preventDefault();
    if (extracted.kind === 'blob') {
      this.coverFile.emit(extracted.blob);
    } else {
      this.coverUrl.emit(extracted.url);
    }
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }

    const tagName = target.tagName;
    return tagName === 'INPUT' || tagName === 'TEXTAREA' || target.isContentEditable;
  }
}
