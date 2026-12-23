import { SharedFileSystemModule } from '@metal-p3/shared/file-system';
import { Module } from '@nestjs/common';
import { AdbController } from './adb.controller';
import { AdbService } from './adb.service';
import { TransferQueueController } from './transfer-queue.controller';
import { TransferQueueService } from './transfer-queue.service';

@Module({
  imports: [SharedFileSystemModule],
  controllers: [AdbController, TransferQueueController],
  providers: [AdbService, TransferQueueService],
  exports: [AdbService, TransferQueueService],
})
export class SharedAdbModule {}
