import { Injectable } from '@angular/core';
import { FastAverageColor } from 'fast-average-color';
import {
  bestMonoFor,
  clampLuminanceDown,
  ensureContrast,
  lightenForContrast,
  luminance,
  Rgb,
  rgbToHsl,
  toHex,
} from './color';
import { BLANK_COVER } from './helpers';

export interface ArtworkTheme {
  background: string;
  surface: string;
  foreground: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
}

export const DEFAULT_ARTWORK_THEME: ArtworkTheme = {
  background: '#000000',
  surface: '#1a1a1a',
  foreground: '#ffffff',
  mutedForeground: '#a0a0a0',
  accent: '#ffffff',
  accentForeground: '#000000',
};

interface ExtractedSwatches {
  dominant: Rgb | null;
  darkVibrant: Rgb | null;
  darkMuted: Rgb | null;
  lightVibrant: Rgb | null;
  lightMuted: Rgb | null;
  vibrant: Rgb | null;
  muted: Rgb | null;
}

function hsvSaturation({ r, g, b }: Rgb): number {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  if (max === 0) return 0;
  return (max - min) / max;
}

function pickMostSaturated(candidates: Array<Rgb | null>): Rgb | null {
  const valid = candidates.filter((c): c is Rgb => c !== null && hsvSaturation(c) > 0.12);
  if (valid.length === 0) return null;
  return valid.reduce((best, c) => (hsvSaturation(c) > hsvSaturation(best) ? c : best));
}

function extractSwatchesFromImage(img: HTMLImageElement, dominantFallback: Rgb | null): ExtractedSwatches {
  const sampleSize = 64;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  if (!ctx) {
    return {
      dominant: dominantFallback,
      darkVibrant: null,
      darkMuted: null,
      lightVibrant: null,
      lightMuted: null,
      vibrant: null,
      muted: null,
    };
  }

  ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
  const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);

  const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;

    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    // 4-bit per channel quantization (4096 possible buckets)
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  }

  let maxCount = 0;
  let dominant: Rgb | null = dominantFallback;
  const entries: Array<{ rgb: Rgb; h: number; s: number; l: number; count: number }> = [];

  for (const b of buckets.values()) {
    const rgb: Rgb = {
      r: Math.round(b.r / b.count),
      g: Math.round(b.g / b.count),
      b: Math.round(b.b / b.count),
    };
    const { h, s, l } = rgbToHsl(rgb);
    entries.push({ rgb, h, s, l, count: b.count });
    if (b.count > maxCount) {
      maxCount = b.count;
      dominant = rgb;
    }
  }

  const pickTarget = (
    targetS: number,
    minS: number,
    maxS: number,
    targetL: number,
    minL: number,
    maxL: number,
  ): Rgb | null => {
    let best: Rgb | null = null;
    let bestScore = -1;

    for (const entry of entries) {
      if (entry.s < minS || entry.s > maxS || entry.l < minL || entry.l > maxL) {
        continue;
      }
      const satScore = 1 - Math.abs(entry.s - targetS);
      const lumScore = 1 - Math.abs(entry.l - targetL);
      const popScore = maxCount > 0 ? entry.count / maxCount : 0;
      const score = satScore * 0.35 + lumScore * 0.45 + popScore * 0.2;
      if (score > bestScore) {
        bestScore = score;
        best = entry.rgb;
      }
    }

    return best;
  };

  return {
    dominant,
    vibrant: pickTarget(1.0, 0.35, 1.0, 0.5, 0.3, 0.7),
    darkVibrant: pickTarget(1.0, 0.35, 1.0, 0.26, 0.0, 0.45),
    lightVibrant: pickTarget(1.0, 0.35, 1.0, 0.74, 0.55, 1.0),
    muted: pickTarget(0.3, 0.0, 0.4, 0.5, 0.3, 0.7),
    darkMuted: pickTarget(0.3, 0.0, 0.4, 0.26, 0.0, 0.45),
    lightMuted: pickTarget(0.3, 0.0, 0.4, 0.74, 0.55, 1.0),
  };
}

function swatchesToTheme(p: ExtractedSwatches): ArtworkTheme {
  const candidates = [p.darkVibrant, p.darkMuted, p.dominant].filter(Boolean) as Rgb[];
  const seed = candidates.sort((a, b) => luminance(a) - luminance(b))[0] ?? { r: 16, g: 16, b: 16 };
  const background = clampLuminanceDown(seed, 0.06);
  const surface = clampLuminanceDown(seed, 0.14);

  const fgSeed = p.lightVibrant ?? p.lightMuted ?? { r: 255, g: 255, b: 255 };
  const foreground = ensureContrast(fgSeed, background, 4.5);
  const mutedForeground = ensureContrast(
    { r: foreground.r * 0.7, g: foreground.g * 0.7, b: foreground.b * 0.7 },
    background,
    3.0,
  );

  const accentSeed =
    pickMostSaturated([p.vibrant, p.lightVibrant, p.darkVibrant, p.lightMuted, p.muted, p.darkMuted, p.dominant]) ?? fgSeed;
  const accent = lightenForContrast(accentSeed, background, 3.0);
  const accentForeground = bestMonoFor(accent);

  return {
    background: toHex(background),
    surface: toHex(surface),
    foreground: toHex(foreground),
    mutedForeground: toHex(mutedForeground),
    accent: toHex(accent),
    accentForeground: toHex(accentForeground),
  };
}

@Injectable({ providedIn: 'root' })
export class ArtworkThemeService {
  private readonly fac = new FastAverageColor();
  private readonly cache = new Map<string, ArtworkTheme>();
  private readonly activeRequests = new WeakMap<HTMLElement, string>();

  async applyThemeToElement(el: HTMLElement, url: string | undefined): Promise<string | undefined> {
    if (!url || url === BLANK_COVER) {
      this.activeRequests.delete(el);
      this.applyStyles(el, DEFAULT_ARTWORK_THEME);
      return DEFAULT_ARTWORK_THEME.accent;
    }

    this.activeRequests.set(el, url);

    const cached = this.cache.get(url);
    if (cached) {
      this.applyStyles(el, cached);
      return cached.accent;
    }

    try {
      const img = new Image();
      img.crossOrigin = 'Anonymous';
      img.src = url;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });

      if (this.activeRequests.get(el) !== url) {
        return undefined;
      }

      let dominantFallback: Rgb | null = null;
      try {
        const color = await this.fac.getColorAsync(img, { algorithm: 'dominant' });
        dominantFallback = { r: color.value[0], g: color.value[1], b: color.value[2] };
      } catch {
        // Canvas sampling below will compute dominant color
      }

      const swatches = extractSwatchesFromImage(img, dominantFallback);
      const theme = swatchesToTheme(swatches);
      this.cache.set(url, theme);

      if (this.activeRequests.get(el) !== url) {
        return undefined;
      }

      this.applyStyles(el, theme);
      return theme.accent;
    } catch (e) {
      console.error('Failed to extract color', e);
      if (this.activeRequests.get(el) === url) {
        this.applyStyles(el, DEFAULT_ARTWORK_THEME);
      }
      return undefined;
    }
  }

  clearTheme(el: HTMLElement): void {
    this.activeRequests.delete(el);
    this.clearStyles(el);
  }

  private applyStyles(el: HTMLElement, theme: ArtworkTheme): void {
    el.style.setProperty('--artwork-bg', theme.background);
    el.style.setProperty('--artwork-surface', theme.surface);
    el.style.setProperty('--artwork-fg', theme.foreground);
    el.style.setProperty('--artwork-muted-fg', theme.mutedForeground);
    el.style.setProperty('--artwork-accent', theme.accent);
    el.style.setProperty('--artwork-accent-fg', theme.accentForeground);

    el.style.setProperty('--mdc-theme-primary', theme.accent, 'important');
    el.style.setProperty('--mat-sys-primary', theme.accent, 'important');
    el.style.setProperty('--sys-primary', theme.accent, 'important');
    el.style.setProperty('--mat-icon-color', theme.foreground, 'important');

    el.style.setProperty('--mat-sys-on-surface', theme.foreground, 'important');
    el.style.setProperty('--mat-sys-on-surface-variant', theme.mutedForeground, 'important');
    el.style.setProperty('color', theme.foreground, 'important');

    el.style.setProperty('--mdc-slider-handle-color', theme.accent, 'important');
    el.style.setProperty('--mdc-slider-focus-handle-color', theme.accent, 'important');
    el.style.setProperty('--mdc-slider-hover-handle-color', theme.accent, 'important');
    el.style.setProperty('--mdc-slider-active-track-color', theme.accent, 'important');
    el.style.setProperty('--mdc-slider-inactive-track-color', `color-mix(in srgb, ${theme.mutedForeground} 35%, transparent)`, 'important');
  }

  private clearStyles(el: HTMLElement): void {
    el.style.removeProperty('--artwork-bg');
    el.style.removeProperty('--artwork-surface');
    el.style.removeProperty('--artwork-fg');
    el.style.removeProperty('--artwork-muted-fg');
    el.style.removeProperty('--artwork-accent');
    el.style.removeProperty('--artwork-accent-fg');

    el.style.removeProperty('--mdc-theme-primary');
    el.style.removeProperty('--mat-sys-primary');
    el.style.removeProperty('--sys-primary');
    el.style.removeProperty('--mat-icon-color');

    el.style.removeProperty('--mat-sys-on-surface');
    el.style.removeProperty('--mat-sys-on-surface-variant');
    el.style.removeProperty('color');

    el.style.removeProperty('--mdc-slider-handle-color');
    el.style.removeProperty('--mdc-slider-focus-handle-color');
    el.style.removeProperty('--mdc-slider-hover-handle-color');
    el.style.removeProperty('--mdc-slider-active-track-color');
    el.style.removeProperty('--mdc-slider-inactive-track-color');
  }
}
