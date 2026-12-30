import {
  RELEASE_RADAR_SYNC_COMPLETE,
  RELEASE_RADAR_SYNC_ERROR,
  RELEASE_RADAR_SYNC_PROGRESS,
  type ReleaseRadarSyncProgress,
  type ReleaseRadarSyncResult,
} from '@metal-p3/release-radar/domain';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway()
export class ReleaseRadarGateway {
  @WebSocketServer() server?: Server;

  syncProgress(progress: ReleaseRadarSyncProgress): void {
    this.server?.emit(RELEASE_RADAR_SYNC_PROGRESS, progress);
  }

  syncComplete(result: ReleaseRadarSyncResult): void {
    this.server?.emit(RELEASE_RADAR_SYNC_COMPLETE, result);
  }

  syncError(error: string): void {
    this.server?.emit(RELEASE_RADAR_SYNC_ERROR, error);
  }
}
