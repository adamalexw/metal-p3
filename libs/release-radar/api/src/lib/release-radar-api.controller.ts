import {
  type IgnoredGenreDto,
  type ReleaseRadarPageResponse,
  type ReleaseRadarQuery,
  type ReleaseRadarSyncStartResponse,
} from '@metal-p3/release-radar/domain';
import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { ReleaseRadarService } from './release-radar.service';

@Controller('release-radar')
export class ReleaseRadarController {
  constructor(private readonly releaseRadarService: ReleaseRadarService) {}

  @Get()
  list(@Query() query: ReleaseRadarQuery): Promise<ReleaseRadarPageResponse> {
    return this.releaseRadarService.list(query);
  }

  @Post('sync')
  sync(@Body() body?: { forceFull?: boolean }): ReleaseRadarSyncStartResponse {
    return this.releaseRadarService.triggerSync(body?.forceFull === true);
  }

  @Get('ignored-genres')
  getIgnoredGenres(): Promise<IgnoredGenreDto[]> {
    return this.releaseRadarService.getIgnoredGenres();
  }

  @Post('ignored-genres')
  createIgnoredGenre(@Body('name') name: string): Promise<IgnoredGenreDto> {
    return this.releaseRadarService.createIgnoredGenre(name);
  }

  @Put('ignored-genres/:id')
  updateIgnoredGenre(@Param('id', ParseIntPipe) id: number, @Body('name') name: string): Promise<IgnoredGenreDto> {
    return this.releaseRadarService.updateIgnoredGenre(id, name);
  }

  @Delete('ignored-genres/:id')
  deleteIgnoredGenre(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.releaseRadarService.deleteIgnoredGenre(id);
  }

  // Static route 'owned' must be declared before ':id'
  @Delete('owned')
  removeOwned(): Promise<{ removed: number }> {
    return this.releaseRadarService.removeAlreadyOwned();
  }

  @Delete(':id')
  deleteOne(@Param('id', ParseIntPipe) id: number): Promise<void> {
    return this.releaseRadarService.deleteOne(id);
  }
}
