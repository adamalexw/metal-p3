import { BASE_PATH_TOKEN } from '@metal-p3/api-interfaces';
import { DbService } from '@metal-p3/shared/database';
import { FileSystemService } from '@metal-p3/shared/file-system';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { difference } from 'lodash';
import { join } from 'path';
import { from, map, Observable } from 'rxjs';
import { MaintenanceGateway } from './maintenance-gateway.service';

@Injectable()
export class FileSystemMaintenanceService {
  private readonly logger = new Logger(FileSystemMaintenanceService.name);
  private extraFilesAbortController?: AbortController;

  constructor(
    private readonly dbService: DbService,
    private readonly fileSystemService: FileSystemService,
    private readonly maintenanceGateway: MaintenanceGateway,
    @Inject(BASE_PATH_TOKEN) private readonly basePath: string,
  ) {}

  getUnmappedFolders(): Observable<string[]> {
    return from(this.dbService.folders()).pipe(
      map((folders) => {
        const fsFolders = this.fileSystemService.getFolders(this.basePath);

        return difference(
          fsFolders,
          folders.map((f) => f.Folder).filter((f): f is string => f !== undefined),
        );
      }),
    );
  }

  getMissingFolders(): Observable<string[]> {
    return from(this.dbService.folders()).pipe(
      map((folders) => {
        const fsFolders = this.fileSystemService.getFolders(this.basePath);

        return difference(
          folders.map((f) => f.Folder).filter((f): f is string => f !== undefined),
          fsFolders,
        );
      }),
    );
  }

  deleteFolder(folder: string) {
    this.fileSystemService.deleteFolder(join(this.basePath, folder));
  }

  extraFiles() {
    this.extraFilesAbortController?.abort();

    const controller = new AbortController();
    this.extraFilesAbortController = controller;

    void this.scanExtraFiles(controller);
  }

  cancelExtraFiles(): void {
    if (this.extraFilesAbortController) {
      this.extraFilesAbortController.abort();
      this.extraFilesAbortController = undefined;
      this.maintenanceGateway.extraFilesComplete();
    }
  }

  private async scanExtraFiles(controller: AbortController): Promise<void> {
    const { signal } = controller;
    const batchSize = 8;

    try {
      const folders = await this.fileSystemService.getFoldersAsync(this.basePath);

      for (let i = 0; i < folders.length; i += batchSize) {
        if (signal.aborted) {
          return;
        }

        const batch = folders.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (folder) => ({
            folder,
            hasExtra: await this.fileSystemService.hasExtraFilesAsync(this.basePath, folder),
          })),
        );

        if (signal.aborted) {
          return;
        }

        for (const { folder, hasExtra } of results) {
          if (hasExtra) {
            this.maintenanceGateway.extraFiles(folder);
          }
        }

        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    } catch (error) {
      this.logger.error('Failed to scan for extra files', error);
    } finally {
      if (this.extraFilesAbortController === controller) {
        this.extraFilesAbortController = undefined;
        this.maintenanceGateway.extraFilesComplete();
      }
    }
  }
}
