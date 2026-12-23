import { computed, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, concat, EMPTY, filter, fromEvent, merge, of, Subject, switchMap, takeUntil, takeWhile, timer } from 'rxjs';
import { AdbService, AdbStatus } from './adb.service';

const POLL_INTERVAL_MS = 10_000;
const CONNECT_RETRY_DELAYS_MS = [0, 1_500, 3_500, 6_000];

const DISCONNECTED: AdbStatus = { wifi: false, device: false, clientIp: null, tailscale: false, queueCount: 0 };

@Injectable({ providedIn: 'root' })
export class AdbStatusService {
  private readonly adbService = inject(AdbService);
  private readonly document = inject(DOCUMENT);

  private readonly refresh$ = new Subject<void>();
  private readonly connectBurst$ = new Subject<void>();

  private readonly status = signal<AdbStatus>(DISCONNECTED);

  readonly wifiConnected = computed(() => this.status().wifi);
  readonly deviceConnected = computed(() => this.status().device);
  readonly transferEnabled = computed(() => this.status().device || Boolean(this.status().tailscale));
  readonly clientIp = computed(() => this.status().clientIp ?? null);
  readonly isTailscale = computed(() => this.status().tailscale ?? false);
  readonly queueCount = computed(() => this.status().queueCount ?? 0);

  constructor() {
    const windowRef = this.document.defaultView;
    const visibility$ = fromEvent(this.document, 'visibilitychange').pipe(filter(() => !this.document.hidden));
    const focus$ = windowRef ? fromEvent(windowRef, 'focus') : EMPTY;

    const burst$ = this.connectBurst$.pipe(
      switchMap(() =>
        concat(...CONNECT_RETRY_DELAYS_MS.map((delayMs, i) => timer(i === 0 ? delayMs : delayMs - CONNECT_RETRY_DELAYS_MS[i - 1]))).pipe(
          takeWhile((_, index) => index === 0 || !this.transferEnabled()),
          takeUntil(this.refresh$),
        ),
      ),
    );

    merge(timer(0, POLL_INTERVAL_MS), this.refresh$, burst$, visibility$, focus$)
      .pipe(
        switchMap(() => this.adbService.adbStatus().pipe(catchError(() => of(DISCONNECTED)))),
        takeUntilDestroyed(),
      )
      .subscribe((status) => this.status.set(status));
  }

  refresh() {
    this.refresh$.next();
  }

  refreshAfterConnect() {
    this.connectBurst$.next();
  }
}
