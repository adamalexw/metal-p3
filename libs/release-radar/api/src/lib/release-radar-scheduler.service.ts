import { PrismaService } from '@metal-p3/shared/database';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ReleaseRadarService } from './release-radar.service';

const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 60 * 1000;
const STARTUP_DELAY_MS = 60 * 1000;

@Injectable()
export class ReleaseRadarSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReleaseRadarSchedulerService.name);
  private startupTimer?: NodeJS.Timeout;
  private intervalTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly releaseRadarService: ReleaseRadarService,
  ) {}

  onModuleInit(): void {
    this.startupTimer = setTimeout(() => {
      void this.checkAndSync();
    }, STARTUP_DELAY_MS);
    this.startupTimer.unref?.();

    this.intervalTimer = setInterval(() => {
      void this.checkAndSync();
    }, CHECK_INTERVAL_MS);
    this.intervalTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = undefined;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = undefined;
    }
  }

  async checkAndSync(): Promise<void> {
    if (this.releaseRadarService.isSyncing()) {
      return;
    }

    try {
      const state = await this.prisma.releaseRadarSyncState.findUnique({ where: { Id: 1 } });
      const lastSynced = state?.LastSyncedAt?.getTime() ?? 0;
      if (!lastSynced || Date.now() - lastSynced >= WEEKLY_MS) {
        this.logger.log('Triggering scheduled weekly Release Radar sync');
        this.releaseRadarService.triggerSync(false);
      }
    } catch (error) {
      this.logger.warn(`Failed to check Release Radar schedule: ${error}`);
    }
  }
}
