import { FileSystemService } from '@metal-p3/shared/file-system';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { TransferQueueService } from './transfer-queue.service';

describe('TransferQueueService', () => {
  let tempDir: string;
  let storePath: string;
  let mp3Path: string;
  let lrcPath: string;
  const originalEnv = process.env['TRANSFER_QUEUE_PATH'];

  const fileSystem = {
    getParentFoler: (file: string) => file.split(/[\\/]/).slice(-2, -1)[0],
    getFilename: (file: string) => file.split(/[\\/]/).pop() ?? '',
  } as unknown as FileSystemService;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'metal-p3-queue-'));
    storePath = join(tempDir, 'queue.json');
    mp3Path = join(tempDir, '01 - Track.mp3');
    lrcPath = join(tempDir, '01 - Track.lrc');
    writeFileSync(mp3Path, 'audio-bytes');
    process.env['TRANSFER_QUEUE_PATH'] = storePath;
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env['TRANSFER_QUEUE_PATH'];
    } else {
      process.env['TRANSFER_QUEUE_PATH'] = originalEnv;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('enqueues tracks with sidecar detection and deduplicates by fullPath', () => {
    writeFileSync(lrcPath, '[00:01.00] lyrics');
    const service = new TransferQueueService(fileSystem);

    const first = service.enqueueTrack(mp3Path);
    expect(first.hasLrc).toBe(true);
    expect(first.filename).toBe('01 - Track.mp3');

    const second = service.enqueueTrack(mp3Path);
    expect(service.getCount()).toBe(1);
    expect(service.getItem(second.id)).toBeDefined();
    expect(service.getItem(first.id)).toBeUndefined();
  });

  it('orders tracks before playlists and omits local paths in public queue', () => {
    const service = new TransferQueueService(fileSystem);

    service.enqueuePlaylist({
      version: 1,
      name: 'Road Trip',
      transferredAt: 1,
      tracks: [{ index: 0, relativePath: 'Album/01 - Track.mp3' }],
    });
    service.enqueueTrack(mp3Path);

    const queue = service.getQueue();
    expect(queue).toHaveLength(2);
    expect(queue[0].type).toBe('track');
    expect('fullPath' in queue[0]).toBe(false);
    expect(queue[1].type).toBe('playlist');
  });

  it('persists across restarts and acknowledges items', () => {
    const service1 = new TransferQueueService(fileSystem);
    const queued = service1.enqueueTrack(mp3Path);

    const service2 = new TransferQueueService(fileSystem);
    expect(service2.getCount()).toBe(1);
    expect(service2.acknowledge(queued.id)).toBe(true);
    expect(service2.getCount()).toBe(0);

    const service3 = new TransferQueueService(fileSystem);
    expect(service3.getCount()).toBe(0);
  });
});
