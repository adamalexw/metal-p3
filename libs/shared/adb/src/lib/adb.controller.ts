import { Device } from '@devicefarmer/adbkit';
import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { from, Observable } from 'rxjs';
import { AdbService } from './adb.service';
import { TransferQueueService } from './transfer-queue.service';

@Controller('adb')
export class AdbController {
  constructor(
    private readonly adbService: AdbService,
    private readonly transferQueueService: TransferQueueService,
  ) {}

  @Post('pair')
  pair(@Body() address: { host: string; port: number; code: string }): Observable<string> {
    return from(this.adbService.pairDevice(address.host, address.port, address.code));
  }

  @Post('connect')
  connect(@Body() address: { host: string; port: number }): Observable<string> {
    return from(this.adbService.connectPhone(address.host, address.port));
  }

  @Get('devices')
  devices(): Observable<Device[]> {
    return from(this.adbService.getDevices());
  }

  @Get('wifi')
  isWifiConnected(): { connected: boolean } {
    return { connected: this.adbService.isWifiConnected() };
  }

  @Post('wifi/connect')
  connectWifi(@Body() body?: { profile?: string }): Promise<{ connected: boolean; profile: string }> {
    return this.adbService.connectWifi(body?.profile);
  }

  @Get('status')
  async status(@Req() req: Request): Promise<{ wifi: boolean; device: boolean; clientIp: string | null; tailscale: boolean; queueCount: number }> {
    const forwarded = req.headers['x-forwarded-for'];
    const forwardedIp = typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : undefined;
    const remoteAddress = forwardedIp || req.socket?.remoteAddress || req.ip;
    const { clientIp, tailscale } = this.adbService.resolveClientInfo(remoteAddress);

    return {
      wifi: this.adbService.isWifiConnected(),
      device: await this.adbService.hasDevice(),
      clientIp,
      tailscale,
      queueCount: this.transferQueueService.getCount(),
    };
  }
}
