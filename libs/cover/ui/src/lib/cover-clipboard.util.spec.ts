import { dataUrlToBlob, extractCoverFromDataTransfer, extractCoverFromHtml, extractCoverFromString, readCoverFromClipboard } from './cover-clipboard.util';

describe('cover-clipboard.util', () => {
  describe('dataUrlToBlob', () => {
    it('converts a base64 image data URL into a Blob', () => {
      const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
      const blob = dataUrlToBlob(dataUrl);

      expect(blob).toBeInstanceOf(Blob);
      expect(blob?.type).toBe('image/png');
      expect(blob?.size).toBeGreaterThan(0);
    });

    it('returns null for non-image data URLs', () => {
      expect(dataUrlToBlob('data:text/plain;base64,SGVsbG8=')).toBeNull();
      expect(dataUrlToBlob('not-a-data-url')).toBeNull();
    });
  });

  describe('extractCoverFromString', () => {
    it('extracts http and https URLs', () => {
      expect(extractCoverFromString('  https://example.com/cover.jpg  ')).toEqual({
        kind: 'url',
        url: 'https://example.com/cover.jpg',
      });
      expect(extractCoverFromString('http://example.com/cover.png')).toEqual({
        kind: 'url',
        url: 'http://example.com/cover.png',
      });
    });

    it('extracts data:image URLs as blobs', () => {
      const result = extractCoverFromString('data:image/jpeg;base64,/9j/4AAQ');
      expect(result?.kind).toBe('blob');
      if (result?.kind === 'blob') {
        expect(result.blob.type).toBe('image/jpeg');
      }
    });

    it('returns null for plain non-URL text', () => {
      expect(extractCoverFromString('Master of Puppets')).toBeNull();
      expect(extractCoverFromString('   ')).toBeNull();
    });
  });

  describe('extractCoverFromHtml', () => {
    it('extracts image src from HTML and decodes &amp;', () => {
      const html = '<meta charset="utf-8"><img src="https://example.com/img?a=1&amp;b=2" alt="cover">';
      expect(extractCoverFromHtml(html)).toEqual({
        kind: 'url',
        url: 'https://example.com/img?a=1&b=2',
      });
    });

    it('returns null when HTML has no img tag', () => {
      expect(extractCoverFromHtml('<p>no image here</p>')).toBeNull();
    });
  });

  describe('extractCoverFromDataTransfer', () => {
    it('returns null for null DataTransfer', () => {
      expect(extractCoverFromDataTransfer(null)).toBeNull();
    });

    it('prefers image file items over URLs', () => {
      const file = new File(['abc'], 'cover.png', { type: 'image/png' });
      const dt = {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
        files: [],
        getData: jest.fn(() => 'https://example.com/fallback.jpg'),
      } as unknown as DataTransfer;

      const result = extractCoverFromDataTransfer(dt);
      expect(result).toEqual({ kind: 'blob', blob: file });
    });

    it('falls back to image files list', () => {
      const file = new File(['abc'], 'cover.jpg', { type: 'image/jpeg' });
      const dt = {
        items: [],
        files: [file],
        getData: jest.fn(() => ''),
      } as unknown as DataTransfer;

      expect(extractCoverFromDataTransfer(dt)).toEqual({ kind: 'blob', blob: file });
    });

    it('extracts first non-comment entry from text/uri-list', () => {
      const dt = {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/uri-list' ? '# comment\nhttps://example.com/cover.jpg\n' : ''),
      } as unknown as DataTransfer;

      expect(extractCoverFromDataTransfer(dt)).toEqual({
        kind: 'url',
        url: 'https://example.com/cover.jpg',
      });
    });

    it('extracts image src from text/html', () => {
      const dt = {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/html' ? '<img src="https://example.com/thumb.webp" />' : ''),
      } as unknown as DataTransfer;

      expect(extractCoverFromDataTransfer(dt)).toEqual({
        kind: 'url',
        url: 'https://example.com/thumb.webp',
      });
    });

    it('extracts URL from text/plain', () => {
      const dt = {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/plain' ? 'https://example.com/plain.jpg' : ''),
      } as unknown as DataTransfer;

      expect(extractCoverFromDataTransfer(dt)).toEqual({
        kind: 'url',
        url: 'https://example.com/plain.jpg',
      });
    });
  });

  describe('readCoverFromClipboard', () => {
    const originalClipboard = navigator.clipboard;

    afterEach(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: originalClipboard,
        configurable: true,
      });
    });

    it('returns unavailable when navigator.clipboard is missing', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: undefined,
        configurable: true,
      });

      await expect(readCoverFromClipboard()).resolves.toEqual({ status: 'unavailable' });
    });

    it('reads an image blob from clipboard.read()', async () => {
      const blob = new Blob(['img'], { type: 'image/png' });
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          read: jest.fn().mockResolvedValue([
            {
              types: ['image/png'],
              getType: jest.fn().mockResolvedValue(blob),
            },
          ]),
        },
        configurable: true,
      });

      await expect(readCoverFromClipboard()).resolves.toEqual({
        status: 'ok',
        cover: { kind: 'blob', blob },
      });
    });

    it('falls back to clipboard.readText() when read() rejects', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          read: jest.fn().mockRejectedValue(new Error('NotAllowedError')),
          readText: jest.fn().mockResolvedValue('https://example.com/pasted.jpg'),
        },
        configurable: true,
      });

      await expect(readCoverFromClipboard()).resolves.toEqual({
        status: 'ok',
        cover: { kind: 'url', url: 'https://example.com/pasted.jpg' },
      });
    });

    it('returns empty when clipboard has no image or URL', async () => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          read: jest.fn().mockResolvedValue([
            {
              types: ['text/plain'],
              getType: jest.fn().mockResolvedValue({ text: async () => 'just some text' }),
            },
          ]),
        },
        configurable: true,
      });

      await expect(readCoverFromClipboard()).resolves.toEqual({ status: 'empty' });
    });
  });
});
