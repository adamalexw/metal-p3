import { BandProps, MetalArchivesAlbumTrack, MetalArchivesSearchResponseItem } from '@metal-p3/api-interfaces';
import { extractUrl } from '@metal-p3/shared/utils';
import { parse } from 'node-html-parser';

export const mapSearchResults = (
  aaData: {
    0: string;
    1: string;
    2: string;
  }[],
): MetalArchivesSearchResponseItem[] => {
  return aaData.map((i) => ({
    artistUrl: extractUrl(i[0]) ?? '',
    albumUrl: extractUrl(i[1]) ?? '',
    releaseType: i[2],
  }));
};

export const extractTracks = (html: string): MetalArchivesAlbumTrack[] => {
  const tracks: MetalArchivesAlbumTrack[] = [];

  const root = parse(html);

  const lyricsTable = root.querySelector('.table_lyrics');

  if (!lyricsTable) {
    return tracks;
  }

  const rows = lyricsTable.querySelectorAll('tr');

  if (rows.length) {
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const tds = row.querySelectorAll('td');

      if (tds.length > 3) {
        const track: MetalArchivesAlbumTrack = { id: '', hasLyrics: false };
        for (let i = 0; i < tds.length; i++) {
          const td = tds[i];

          switch (i) {
            case 0:
              track.id = td.querySelector('a')?.getAttribute('name') || '';
              track.trackNumber = td.textContent.trim().replace('.', '').padStart(2, '0');
              break;
            case 1:
              track.title = td.textContent.replace(/\n/g, '').trim();
              break;
            case 2:
              track.duration = td.textContent;
              break;
            case 3:
              track.hasLyrics = td.textContent.includes('Show lyrics');
              break;
          }
        }

        if (track.id) {
          tracks.push(track);
        }
      }
    }
  }

  return tracks;
};

export const extractBandProps = (html: string): BandProps => {
  const props: BandProps = {
    country: '',
    genre: '',
  };

  const root = parse(html);

  const statsTable = root.querySelector('#band_stats');

  if (!statsTable) {
    return props;
  }

  const row1 = statsTable.querySelector('dl.float_left');
  const row2 = statsTable.querySelector('dl.float_right');

  props.country = row1?.querySelector('dd > a')?.textContent ?? '';
  props.genre = row2?.querySelector('dd')?.textContent?.replace(/\//g, ' - ') ?? '';

  return props;
};

export interface UpcomingReleaseRow {
  band: string;
  bandUrl?: string;
  album: string;
  albumUrl?: string;
  type: string;
  genre: string;
  releaseDate: Date;
  releaseDateText: string;
  dateAdded?: Date;
}

const MONTH_INDEX: Record<string, number> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

export const parseMetalArchivesDate = (raw: string): Date | null => {
  if (!raw) {
    return null;
  }

  const trimmed = raw.trim().replace(/(\d+)(st|nd|rd|th)/gi, '$1');
  if (!trimmed) {
    return null;
  }

  // ISO date: YYYY-MM-DD
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]) - 1;
    const day = Number(isoMatch[3]);
    const date = new Date(Date.UTC(year, month, day));
    return Number.isNaN(date.getTime()) ? null : date;
  }

  // Month Day, Year (e.g. "May 15, 2026" or "April 1, 2026")
  const fullMatch = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
  if (fullMatch) {
    const month = MONTH_INDEX[fullMatch[1].toLowerCase()];
    const day = Number(fullMatch[2]);
    const year = Number(fullMatch[3]);
    if (month !== undefined && day >= 1 && day <= 31) {
      const date = new Date(Date.UTC(year, month, day));
      return Number.isNaN(date.getTime()) ? null : date;
    }
  }

  // Month Year (e.g. "May 2026")
  const monthYearMatch = /^([A-Za-z]+)\s+(\d{4})$/.exec(trimmed);
  if (monthYearMatch) {
    const month = MONTH_INDEX[monthYearMatch[1].toLowerCase()];
    const year = Number(monthYearMatch[2]);
    if (month !== undefined) {
      const date = new Date(Date.UTC(year, month, 1));
      return Number.isNaN(date.getTime()) ? null : date;
    }
  }

  // Year only (e.g. "2026")
  const yearMatch = /^(\d{4})$/.exec(trimmed);
  if (yearMatch) {
    const year = Number(yearMatch[1]);
    return new Date(Date.UTC(year, 0, 1));
  }

  // Fallback parser (handles timestamps with time component like Date Added)
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed;
  }

  return null;
};

export const parseUpcomingRow = (row: string[]): UpcomingReleaseRow | null => {
  if (!Array.isArray(row) || row.length < 5) {
    return null;
  }

  const bandRoot = parse(row[0] ?? '');
  const bandLink = bandRoot.querySelector('a');
  const band = (bandLink?.textContent ?? bandRoot.textContent ?? '').trim();
  const bandUrl = bandLink?.getAttribute('href')?.trim() || undefined;

  const albumRoot = parse(row[1] ?? '');
  const albumLink = albumRoot.querySelector('a');
  const album = (albumLink?.textContent ?? albumRoot.textContent ?? '').trim();
  const albumUrl = albumLink?.getAttribute('href')?.trim() || undefined;

  const type = parse(row[2] ?? '').textContent.trim();
  const genre = parse(row[3] ?? '').textContent.trim();
  const releaseDateText = parse(row[4] ?? '').textContent.trim();
  const dateAddedText = row[5] ? parse(row[5]).textContent.trim() : '';

  if (!band || !album) {
    return null;
  }

  const releaseDate = parseMetalArchivesDate(releaseDateText);
  if (!releaseDate) {
    return null;
  }

  const dateAdded = dateAddedText ? parseMetalArchivesDate(dateAddedText) ?? undefined : undefined;

  return {
    band,
    bandUrl,
    album,
    albumUrl,
    type,
    genre,
    releaseDate,
    releaseDateText,
    dateAdded,
  };
};
