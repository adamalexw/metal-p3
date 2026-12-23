export type ExtractedCover = { kind: 'blob'; blob: Blob } | { kind: 'url'; url: string };

export type ClipboardReadResult = { status: 'ok'; cover: ExtractedCover } | { status: 'empty' } | { status: 'unavailable' };

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = dataUrl.match(/^data:(image\/[^;]+);base64,(.+)$/i);
  if (!match) {
    return null;
  }

  try {
    const mime = match[1];
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

export function extractCoverFromString(raw: string): ExtractedCover | null {
  const value = raw.trim();
  if (!value) {
    return null;
  }

  if (/^data:image\//i.test(value)) {
    const blob = dataUrlToBlob(value);
    return blob ? { kind: 'blob', blob } : null;
  }

  if (/^https?:\/\//i.test(value)) {
    return { kind: 'url', url: value };
  }

  return null;
}

export function extractCoverFromHtml(html: string): ExtractedCover | null {
  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (!match) {
    return null;
  }

  const src = match[1].replace(/&amp;/g, '&');
  return extractCoverFromString(src);
}

export function extractCoverFromDataTransfer(dt: DataTransfer | null): ExtractedCover | null {
  if (!dt) {
    return null;
  }

  if (dt.items) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          return { kind: 'blob', blob: file };
        }
      }
    }
  }

  if (dt.files) {
    for (let i = 0; i < dt.files.length; i++) {
      const file = dt.files[i];
      if (file.type.startsWith('image/')) {
        return { kind: 'blob', blob: file };
      }
    }
  }

  // text/uri-list is set when dragging an image element — gives the image URL directly
  const uriList = dt.getData('text/uri-list');
  if (uriList) {
    const first = uriList
      .split('\n')
      .map((u) => u.trim())
      .find((u) => u && !u.startsWith('#'));
    if (first) {
      const extracted = extractCoverFromString(first);
      if (extracted) {
        return extracted;
      }
    }
  }

  // text/html is set for rich drags/pastes — extract the <img src> (e.g. Google Image Search thumbnails)
  const html = dt.getData('text/html');
  if (html) {
    const extracted = extractCoverFromHtml(html);
    if (extracted) {
      return extracted;
    }
  }

  const text = dt.getData('text/plain') || dt.getData('text');
  if (text) {
    return extractCoverFromString(text);
  }

  return null;
}

export async function readCoverFromClipboard(): Promise<ClipboardReadResult> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { status: 'unavailable' };
  }

  if (typeof navigator.clipboard.read === 'function') {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          return { status: 'ok', cover: { kind: 'blob', blob } };
        }

        if (item.types.includes('text/html')) {
          const htmlBlob = await item.getType('text/html');
          const html = await htmlBlob.text();
          const extracted = extractCoverFromHtml(html);
          if (extracted) {
            return { status: 'ok', cover: extracted };
          }
        }

        if (item.types.includes('text/plain')) {
          const textBlob = await item.getType('text/plain');
          const text = await textBlob.text();
          const extracted = extractCoverFromString(text);
          if (extracted) {
            return { status: 'ok', cover: extracted };
          }
        }
      }

      return { status: 'empty' };
    } catch {
      // Fall through to readText or unavailable
    }
  }

  if (typeof navigator.clipboard.readText === 'function') {
    try {
      const text = await navigator.clipboard.readText();
      const extracted = extractCoverFromString(text);
      return extracted ? { status: 'ok', cover: extracted } : { status: 'empty' };
    } catch {
      return { status: 'unavailable' };
    }
  }

  return { status: 'unavailable' };
}

export async function copyCoverImageToClipboard(coverUrl: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return false;
  }

  try {
    const response = await fetch(coverUrl);
    const blob = await response.blob();
    const pngBlob = blob.type === 'image/png' ? blob : await convertBlobToPng(blob);
    if (!pngBlob) {
      return false;
    }

    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

function convertBlobToPng(blob: Blob): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(blob);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((png) => resolve(png), 'image/png');
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };

    img.src = objectUrl;
  });
}

