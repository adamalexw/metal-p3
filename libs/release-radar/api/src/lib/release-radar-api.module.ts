import { SharedDatabaseModule } from '@metal-p3/shared/database';
import { SharedMetalArchivesModule } from '@metal-p3/shared/metal-archives';
import { Module } from '@nestjs/common';
import { ReleaseRadarController } from './release-radar-api.controller';
import { ReleaseRadarGateway } from './release-radar-gateway.service';
import { ReleaseRadarSchedulerService } from './release-radar-scheduler.service';
import { ReleaseRadarService } from './release-radar.service';

@Module({
  imports: [SharedDatabaseModule, SharedMetalArchivesModule],
  controllers: [ReleaseRadarController],
  providers: [ReleaseRadarService, ReleaseRadarGateway, ReleaseRadarSchedulerService],
})
export class ReleaseRadarApiModule {}
