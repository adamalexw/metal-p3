import { Module } from '@nestjs/common';
import { DbService } from './db.service';
import { PrismaService } from './prisma.service';

@Module({
  providers: [DbService, PrismaService],
  exports: [DbService, PrismaService],
})
export class SharedDatabaseModule {}
