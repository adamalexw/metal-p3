jest.mock('@metal-p3/shared/utils', () => ({
  extractUrl: jest.fn(),
}));

import { parseMetalArchivesDate, parseUpcomingRow } from './metal-archives-helpers';

describe('parseMetalArchivesDate', () => {
  it('parses full ordinal date strings as UTC', () => {
    const d1 = parseMetalArchivesDate('May 15th, 2026');
    expect(d1?.toISOString()).toBe('2026-05-15T00:00:00.000Z');

    const d2 = parseMetalArchivesDate('April 1st, 2026');
    expect(d2?.toISOString()).toBe('2026-04-01T00:00:00.000Z');

    const d3 = parseMetalArchivesDate('December 2nd, 2026');
    expect(d3?.toISOString()).toBe('2026-12-02T00:00:00.000Z');

    const d4 = parseMetalArchivesDate('March 3rd, 2026');
    expect(d4?.toISOString()).toBe('2026-03-03T00:00:00.000Z');
  });

  it('parses Month Year as the 1st of that month UTC', () => {
    const d = parseMetalArchivesDate('May 2026');
    expect(d?.toISOString()).toBe('2026-05-01T00:00:00.000Z');
  });

  it('parses YYYY as January 1 UTC', () => {
    const d = parseMetalArchivesDate('2026');
    expect(d?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('parses ISO dates YYYY-MM-DD', () => {
    const d = parseMetalArchivesDate('2026-05-15');
    expect(d?.toISOString()).toBe('2026-05-15T00:00:00.000Z');
  });

  it('returns null for empty or unparseable values', () => {
    expect(parseMetalArchivesDate('')).toBeNull();
    expect(parseMetalArchivesDate('   ')).toBeNull();
    expect(parseMetalArchivesDate('TBA')).toBeNull();
  });
});

describe('parseUpcomingRow', () => {
  it('parses a 6-tuple DataTables row into an UpcomingReleaseRow', () => {
    const row = [
      '<a href="https://www.metal-archives.com/bands/Test_Band/123">Test Band</a>',
      '<a href="https://www.metal-archives.com/albums/Test_Band/Test_Album/456">Test Album</a>',
      'Full-length',
      'Melodic Death Metal',
      'May 15th, 2026',
      'April 10th, 2026',
    ];

    const parsed = parseUpcomingRow(row);
    expect(parsed).toEqual({
      band: 'Test Band',
      bandUrl: 'https://www.metal-archives.com/bands/Test_Band/123',
      album: 'Test Album',
      albumUrl: 'https://www.metal-archives.com/albums/Test_Band/Test_Album/456',
      type: 'Full-length',
      genre: 'Melodic Death Metal',
      releaseDate: new Date(Date.UTC(2026, 4, 15)),
      releaseDateText: 'May 15th, 2026',
      dateAdded: new Date(Date.UTC(2026, 3, 10)),
    });
  });

  it('handles missing dateAdded gracefully', () => {
    const row = ['<a href="https://ma/b/1">Band</a>', '<a href="https://ma/a/2">Album</a>', 'EP', 'Black Metal', 'May 2026'];
    const parsed = parseUpcomingRow(row);
    expect(parsed?.band).toBe('Band');
    expect(parsed?.dateAdded).toBeUndefined();
    expect(parsed?.releaseDate.toISOString()).toBe('2026-05-01T00:00:00.000Z');
  });

  it('returns null when releaseDate is invalid or row is malformed', () => {
    expect(parseUpcomingRow([])).toBeNull();
    expect(parseUpcomingRow(['Band', 'Album', 'EP', 'Metal', 'TBA', ''])).toBeNull();
    expect(parseUpcomingRow(['', 'Album', 'EP', 'Metal', 'May 2026', ''])).toBeNull();
  });
});
