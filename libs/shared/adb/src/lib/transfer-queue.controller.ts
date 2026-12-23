import { Controller, Delete, Get, HttpStatus, NotFoundException, Param, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { existsSync } from 'fs';
import { PublicQueuedTransferItem, TransferQueueService } from './transfer-queue.service';

@Controller('transfer')
export class TransferQueueController {
  constructor(private readonly transferQueueService: TransferQueueService) {}

  @Get('queue')
  getQueue(): { items: PublicQueuedTransferItem[] } {
    return { items: this.transferQueueService.getQueue() };
  }

  @Get('file/:id')
  downloadFile(@Param('id') id: string, @Query('sidecar') sidecar: string | undefined, @Res() res: Response) {
    const item = this.transferQueueService.getItem(id);
    if (!item || item.type !== 'track') {
      throw new NotFoundException(`Queued track ${id} not found`);
    }

    const filePath = sidecar === 'lrc' ? item.lrcPath : item.fullPath;
    if (!filePath || !existsSync(filePath)) {
      throw new NotFoundException(`File not found for queued track ${id}`);
    }

    res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) {
        res.status(HttpStatus.NOT_FOUND).send();
      }
    });
  }

  @Delete('queue/:id')
  acknowledge(@Param('id') id: string): { removed: boolean; remaining: number } {
    const removed = this.transferQueueService.acknowledge(id);
    return { removed, remaining: this.transferQueueService.getCount() };
  }

  @Delete('queue')
  clear(): { remaining: number } {
    this.transferQueueService.clear();
    return { remaining: 0 };
  }
}
