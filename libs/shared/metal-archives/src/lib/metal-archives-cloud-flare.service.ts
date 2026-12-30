import type { BandProps, MetalArchivesAlbumTrack, MetalArchivesSearchResponse } from '@metal-p3/api-interfaces';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { parse } from 'node-html-parser';
import type { Browser } from 'puppeteer';
import puppeteer from 'puppeteer-extra';
// import createPuppeteerStealth from 'puppeteer-extra-plugin-stealth';
import { Observable, catchError, from, map, of } from 'rxjs';
import { extractBandProps, extractTracks, mapSearchResults, parseUpcomingRow, type UpcomingReleaseRow } from './metal-archives-helpers';

const idleCloseMs = 60_000;

@Injectable()
export class MetalArchivesService implements OnModuleDestroy {
  readonly baseUrl = 'https://www.metal-archives.com/';

  private browserPromise: Promise<Browser> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idleTimer?: NodeJS.Timeout;
  private stealthRegistered = false;

  findUrl(artist: string, album: string): Observable<MetalArchivesSearchResponse> {
    return this.getApiResponse<MetalArchivesSearchResponse>(
      `${this.baseUrl}search/ajax-advanced/searching/albums/?bandName=${encodeURIComponent(artist)}&releaseTitle=${encodeURIComponent(album)}`,
      'iTotalRecords',
      true,
    ).pipe(
      map((response) => ({ ...response, results: mapSearchResults(response.aaData) })),
      catchError((error) => {
        console.error(error);
        return of({
          iTotalRecords: 0,
          aaData: [],
          results: [],
        });
      }),
    );
  }

  getTracks(url: string): Observable<MetalArchivesAlbumTrack[]> {
    return this.downloadPage(url).pipe(map((html) => extractTracks(html)));
  }

  getLyrics(trackId: string): Observable<string> {
    return this.getApiResponse<string>(`${this.baseUrl}release/ajax-view-lyrics/id/${trackId}`, '<br>').pipe(map((htmlLyrics) => parse(htmlLyrics).innerText));
  }

  getBandProps(url: string): Observable<BandProps> {
    return this.downloadPage(url).pipe(map((html) => extractBandProps(html)));
  }

  getCoverUrl(url: string): Observable<string | null> {
    return this.downloadPage(url).pipe(
      map((html) => {
        const root = parse(html);
        const coverLink = root.querySelector('#cover');
        return coverLink ? coverLink.getAttribute('href') ?? null : null;
      })
    );
  }

  getUpcomingReleases(options?: {
    stopBeforeDateAdded?: Date;
    onPage?: (info: { page: number; fetched: number; total: number }) => void;
  }): Promise<{ releases: UpcomingReleaseRow[]; maxDateAdded?: Date; totalRecords: number; stoppedEarly: boolean }> {
    return this.enqueue(async () => {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = undefined;
      }

      try {
        const browser = await this.getBrowser();
        const defaultPage = (await browser.pages())[0];

        await defaultPage.goto(`${this.baseUrl}release/upcoming`);
        await defaultPage.waitForSelector('#MA_logo', { timeout: 15000 }).catch((error) => Logger.warn(`Upcoming page wait warning: ${error}`));

        const releases: UpcomingReleaseRow[] = [];
        let maxDateAdded: Date | undefined;
        let totalRecords = 0;
        let stoppedEarly = false;
        let start = 0;
        let page = 1;
        const pageSize = 100;

        while (true) {
          const url = `/release/ajax-upcoming/json/1?sEcho=${page}&iColumns=6&iDisplayStart=${start}&iDisplayLength=${pageSize}&iSortCol_0=5&sSortDir_0=desc&bSortable_5=true`;
          const data = (await defaultPage.evaluate(async (fetchUrl: string) => {
            const response = await fetch(fetchUrl, { credentials: 'same-origin' });
            if (!response.ok) {
              throw new Error(`HTTP ${response.status} fetching ${fetchUrl}`);
            }
            return response.json();
          }, url)) as { iTotalRecords?: number; aaData?: string[][] };

          if (!data?.aaData?.length) {
            break;
          }

          totalRecords = data.iTotalRecords ?? totalRecords;
          let validDateAddedOnPage = 0;
          let allOlderThanStop = true;

          for (const rawRow of data.aaData) {
            const parsed = parseUpcomingRow(rawRow);
            if (!parsed) {
              continue;
            }

            releases.push(parsed);

            if (parsed.dateAdded) {
              validDateAddedOnPage++;
              if (!maxDateAdded || parsed.dateAdded > maxDateAdded) {
                maxDateAdded = parsed.dateAdded;
              }
              if (options?.stopBeforeDateAdded && parsed.dateAdded >= options.stopBeforeDateAdded) {
                allOlderThanStop = false;
              }
            }
          }

          start += data.aaData.length;
          options?.onPage?.({ page, fetched: start, total: totalRecords });

          if (options?.stopBeforeDateAdded && validDateAddedOnPage > 0 && allOlderThanStop) {
            stoppedEarly = true;
            break;
          }

          if (totalRecords > 0 && start >= totalRecords) {
            break;
          }

          page += 1;
          await new Promise((resolve) => setTimeout(resolve, 600));
        }

        return { releases, maxDateAdded, totalRecords, stoppedEarly };
      } catch (error) {
        await this.closeBrowser();
        throw error;
      } finally {
        this.scheduleIdleClose();
      }
    });
  }

  private getApiResponse<T>(url: string, waitItem: string, isJson = false): Observable<T> {
    return from(this.getPageContents<T>(url, 'url', waitItem, isJson)).pipe(
      catchError((err) => {
        console.error(err);
        return of('' as T);
      }),
    );
  }

  private downloadPage(url: string): Observable<string> {
    return from(this.getPageContents<string>(url, 'page', '#MA_logo')).pipe(
      catchError((err) => {
        console.error(err);
        return of('');
      }),
    );
  }

  onModuleDestroy(): Promise<void> {
    return this.closeBrowser();
  }

  // All calls share one browser and its default page, so they run one at a time
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browserPromise) {
      try {
        const existing = await this.browserPromise;
        if (existing.connected) {
          return existing;
        }
      } catch {
        // relaunch below
      }
    }

    if (!this.stealthRegistered) {
      const StealthPlugin = require('puppeteer-extra-plugin-stealth');
      const puppeteerStealth = StealthPlugin();

      // const puppeteerStealth = createPuppeteerStealth();
      puppeteerStealth.enabledEvasions.delete('user-agent-override');
      puppeteer.use(puppeteerStealth);
      this.stealthRegistered = true;
    }

    this.browserPromise = puppeteer.launch({
      headless: false,
      targetFilter: (target) => target.type() !== 'other',
      args: ['--window-position=-32000,-32000', '--window-size=800,600'],
    });

    return this.browserPromise;
  }

  private scheduleIdleClose(): void {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
    }
    const timer = setTimeout(() => {
      void this.enqueue(async () => {
        if (this.idleTimer !== timer) {
          return;
        }
        await this.closeBrowser();
      });
    }, idleCloseMs);
    timer.unref?.();
    this.idleTimer = timer;
  }

  private async closeBrowser(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }

    const pending = this.browserPromise;
    this.browserPromise = null;

    if (!pending) {
      return;
    }

    try {
      const browser = await pending;
      await browser.close();
    } catch (error) {
      Logger.warn(`Failed to close browser: ${error}`);
    }
  }

  private getPageContents<T>(url: string, waitFor: 'page' | 'url', waitItem: string, isJson = false): Promise<T> {
    return this.enqueue(async () => {
      if (this.idleTimer) {
        clearTimeout(this.idleTimer);
        this.idleTimer = undefined;
      }

      try {
        const browser = await this.getBrowser();
        const defaultPage = (await browser.pages())[0]; // <-- bypasses Cloudflare

        await defaultPage.goto(url);

        if (waitFor === 'url') {
          await defaultPage.waitForFunction(`document.querySelector("body").innerHTML.includes("${waitItem}")`);
          const content = await defaultPage.content();

          if (!isJson) {
            return content as T;
          }

          return JSON.parse(this.extractApiResponse(content)) as T;
        }

        await defaultPage.waitForSelector(waitItem, { timeout: 10000 }).catch((error) => console.error(error));
        return (await defaultPage.content()) as T;
      } catch (error) {
        // a failed navigation can leave the shared page in an unknown state — start clean next call
        await this.closeBrowser();
        throw error;
      } finally {
        this.scheduleIdleClose();
      }
    });
  }

  private extractApiResponse(content: string) {
    const start = content.indexOf('{');
    const end = content.indexOf('}');

    const json = content
      .substring(start, end + 1)
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>');

    return json;
  }
}
