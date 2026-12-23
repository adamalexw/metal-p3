import Adb, { Device } from '@devicefarmer/adbkit';
import { FileSystemService } from '@metal-p3/shared/file-system';
import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { networkInterfaces, tmpdir } from 'os';
import { basename, dirname, extname, join } from 'path';
import { promisify } from 'util';

export interface PlaylistManifestTrack {
  index: number;
  relativePath: string;
}

export interface PlaylistManifest {
  version: 1;
  playlistId?: number | string;
  name: string;
  transferredAt: number;
  tracks: PlaylistManifestTrack[];
}

const MOBILE_PACKAGE = 'com.metalp3.mobile';
const DEFAULT_WIFI_PROFILE = 'Cadelai';
const WIFI_CONNECT_TIMEOUT_MS = 15_000;
const WIFI_POLL_INTERVAL_MS = 500;

const execFileAsync = promisify(execFile);

@Injectable()
export class AdbService {
  private readonly adbPath: string;
  private readonly client: ReturnType<typeof Adb.createClient>;

  constructor(private readonly fileSystemService: FileSystemService) {
    const sdkRoot = process.env['ANDROID_SDK_ROOT'] ?? process.env['ANDROID_HOME'];
    this.adbPath = sdkRoot ? join(sdkRoot, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb';
    this.client = Adb.createClient({ bin: this.adbPath, port: 5037 });
  }

  async getDevices(): Promise<Device[]> {
    const devices = await this.client.listDevices();

    if (!devices.length) {
      return Promise.reject(new Error('no devices connected'));
    }

    const onlineDevices = devices.filter((d: Device) => ['device', 'emulator'].includes(d.type));

    return onlineDevices;
  }

  async hasDevice(): Promise<boolean> {
    try {
      const devices = await this.client.listDevices();
      return devices.some((d: Device) => ['device', 'emulator'].includes(d.type));
    } catch (err: unknown) {
      console.warn('Could not list devices:', err instanceof Error ? err.message : err);
      return false;
    }
  }

  async pairDevice(host: string, port: number, code: string): Promise<string> {
    try {
      const { stdout } = await execFileAsync(this.adbPath, ['pair', `${host}:${port}`, code]);
      const output = stdout.trim();
      if (/^failed\b/i.test(output)) {
        return Promise.reject(new Error(output));
      }
      return output;
    } catch (err: unknown) {
      if (err instanceof Error) {
        console.error('Pairing failed:', err.message);
        return Promise.reject(new Error(err.message));
      }
      console.error('Pairing failed:', err);
      return Promise.reject(new Error('Pairing failed'));
    }
  }

  async connectPhone(host: string, port: number): Promise<string> {
    try {
      const connected = await this.client.connect(host, port);
      return connected ? `connected to ${host}:${port}` : `already connected to ${host}:${port}`;
    } catch (err: unknown) {
      if (err instanceof Error) {
        console.error('Connection failed:', err.message);
        return Promise.reject(new Error(err.message));
      }
      console.error('Connection failed:', err);
      return Promise.reject(new Error('Connection failed'));
    }
  }

  async transferFile(file: string) {
    try {
      const parentFolder = this.fileSystemService.getParentFoler(file);
      const filename = this.fileSystemService.getFilename(file);
      const dest = `/storage/emulated/0/Music/${parentFolder}/${filename}`;

      const lrcStem = basename(file, extname(file));
      const lrcSrc = join(dirname(file), `${lrcStem}.lrc`);
      const hasSidecar = existsSync(lrcSrc);
      const lrcDest = hasSidecar ? `/storage/emulated/0/Music/${parentFolder}/${lrcStem}.lrc` : null;

      const devices = await this.getDevices();

      await Promise.all(
        devices.map(async (device: Device) => {
          const deviceClient = this.client.getDevice(device.id);
          await this.pushAndScan(deviceClient, file, dest);
          if (lrcDest) {
            await this.pushAndScan(deviceClient, lrcSrc, lrcDest);
          }
        }),
      );
    } catch (err: unknown) {
      if (err instanceof Error) {
        console.error('Something went wrong:', err.stack);
        return Promise.reject(new Error(err.stack));
      }
      console.error('Something went wrong:', err);
      return Promise.reject(new Error('Something went wrong'));
    }
  }

  async transferPlaylistManifest(manifest: PlaylistManifest): Promise<void> {
    const slug = this.slugify(manifest.name);
    if (!slug) {
      return Promise.reject(new Error('Playlist name produced an empty slug'));
    }

    const tempDir = mkdtempSync(join(tmpdir(), 'metalp3-manifest-'));
    const tempPath = join(tempDir, `${slug}.json`);
    // App's scoped external dir — readable by the mobile app without MANAGE_EXTERNAL_STORAGE.
    const dest = `/storage/emulated/0/Android/data/com.metalp3.mobile/files/playlists/${slug}.json`;

    try {
      writeFileSync(tempPath, JSON.stringify(manifest), 'utf8');
      const devices = await this.getDevices();

      await Promise.all(
        devices.map(async (device: Device) => {
          const deviceClient = this.client.getDevice(device.id);
          await this.push(deviceClient, tempPath, dest);
          // Nudge the app to the foreground so it reconciles the manifest now
          // rather than on its next app-focus. Best-effort — a failure here
          // doesn't fail the transfer; the app will still pick it up later.
          await this.wakeMobileApp(deviceClient);
        }),
      );
    } catch (err: unknown) {
      if (err instanceof Error) {
        console.error('Manifest transfer failed:', err.stack);
        throw new Error(err.message);
      }
      console.error('Manifest transfer failed:', err);
      throw new Error('Manifest transfer failed');
    } finally {
      try {
        rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // best effort cleanup
      }
    }
  }

  private slugify(name: string): string {
    return name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  private async wakeMobileApp(deviceClient: ReturnType<ReturnType<typeof Adb.createClient>['getDevice']>): Promise<void> {
    try {
      // monkey launches the package's main/launcher activity without us needing
      // to know its fully-qualified class name. If the app is already open this
      // brings it to the foreground, which fires its app-focus reconcile.
      await deviceClient.shell(`monkey -p ${MOBILE_PACKAGE} -c android.intent.category.LAUNCHER 1`);
    } catch (err) {
      // Best-effort: device asleep, app not installed, monkey unavailable, etc.
      console.warn('Could not wake mobile app after manifest transfer:', err instanceof Error ? err.message : err);
    }
  }

  private async push(deviceClient: ReturnType<ReturnType<typeof Adb.createClient>['getDevice']>, src: string, dest: string): Promise<void> {
    const transfer = await deviceClient.push(src, dest);
    await new Promise<void>((resolve, reject) => {
      transfer.on('end', () => resolve());
      transfer.on('error', reject);
    });
  }

  private async pushAndScan(deviceClient: ReturnType<ReturnType<typeof Adb.createClient>['getDevice']>, src: string, dest: string): Promise<void> {
    const transfer = await deviceClient.push(src, dest);
    await new Promise<void>((resolve, reject) => {
      transfer.on('end', () => {
        const command = `am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d "file://${dest}"`;
        deviceClient
          .shell(command)
          .then(() => resolve())
          .catch(reject);
      });
      transfer.on('error', reject);
    });
  }

  isWifiConnected(): boolean {
    const interfaces = networkInterfaces();
    return Object.entries(interfaces).some(([name, addrs]) => {
      const isWifi = /wi.?fi|wlan|wlp/i.test(name);
      return isWifi && (addrs ?? []).some((a) => !a.internal && a.family === 'IPv4');
    });
  }

  resolveClientInfo(remoteAddress?: string): { clientIp: string | null; tailscale: boolean } {
    if (!remoteAddress) {
      return { clientIp: null, tailscale: false };
    }

    const normalized = remoteAddress.trim().replace(/^::ffff:/i, '');
    if (!normalized || normalized === '127.0.0.1' || normalized === '::1' || normalized === 'localhost') {
      return { clientIp: null, tailscale: false };
    }

    const localAddresses = new Set(
      Object.values(networkInterfaces())
        .flat()
        .map((addr) => addr?.address)
        .filter((addr): addr is string => Boolean(addr)),
    );

    if (localAddresses.has(normalized)) {
      return { clientIp: null, tailscale: false };
    }

    return { clientIp: normalized, tailscale: this.isTailscaleIp(normalized) };
  }

  private isTailscaleIp(ip: string): boolean {
    if (/^fd7a:115c:a1e0:/i.test(ip)) {
      return true;
    }

    const parts = ip.split('.').map(Number);
    return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
  }

  async connectWifi(profile?: string): Promise<{ connected: boolean; profile: string }> {
    const targetProfile = profile?.trim() || process.env['WIFI_PROFILE']?.trim() || DEFAULT_WIFI_PROFILE;

    if (this.isWifiConnected()) {
      return { connected: true, profile: targetProfile };
    }

    if (process.platform !== 'win32') {
      throw new Error('Automatic WiFi connection is only supported on Windows');
    }

    try {
      await execFileAsync('netsh', ['wlan', 'connect', `name=${targetProfile}`]);
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error('WiFi connection failed:', detail);
      throw new Error(`Failed to connect to WiFi '${targetProfile}': ${detail}`);
    }

    const deadline = Date.now() + WIFI_CONNECT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.isWifiConnected()) {
        return { connected: true, profile: targetProfile };
      }
      await new Promise((resolve) => setTimeout(resolve, WIFI_POLL_INTERVAL_MS));
    }

    throw new Error(`Timed out waiting for WiFi '${targetProfile}' to connect`);
  }
}
