import { EventSubscription, requireNativeModule } from 'expo-modules-core';
import { PermissionsAndroid } from 'react-native';
import type {
  Artwork,
  DeleteTracksResult,
  Lyrics,
  PermissionStatus,
  ScanOptions,
  SyncedLyrics,
  Track,
  TrackExtras,
  TrackTags,
} from './src/MetalP3Media.types';

export * from './src/MetalP3Media.types';

interface NativeModule {
  audioPermission: string;
  getPermissionsAsync(): Promise<PermissionStatus>;
  scanAudioAsync(options?: ScanOptions): Promise<Track[]>;
  searchAsync(query: string, limit?: number): Promise<Track[]>;
  getTrackAsync(uri: string): Promise<TrackTags | null>;
  getArtworkAsync(uri: string): Promise<Artwork | null>;
  getLyricsAsync(uri: string): Promise<Lyrics | null>;
  getSyncedLyricsAsync(uri: string): Promise<SyncedLyrics | null>;
  getExtrasAsync(uri: string): Promise<TrackExtras | null>;
  deleteTracksAsync(uris: string[]): Promise<DeleteTracksResult>;
  deleteAlbumFolderAsync(audioUris: string[]): Promise<DeleteTracksResult>;
  checkTrackExistsAsync(uri: string): Promise<boolean>;
  downloadToMusicAsync(url: string, folder: string, filename: string): Promise<string>;
  saveLrcSidecarAsync(url: string, folder: string, filename: string): Promise<boolean>;
  savePlaylistManifestAsync(slug: string, json: string): Promise<boolean>;
  addListener(eventName: 'mediaChanged', listener: () => void): EventSubscription;
}

const native = requireNativeModule<NativeModule>('MetalP3Media');

async function requestPermissionsAsync(): Promise<PermissionStatus> {
  const perm = native.audioPermission as
    | typeof PermissionsAndroid.PERMISSIONS.READ_MEDIA_AUDIO
    | typeof PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;

  const result = await PermissionsAndroid.request(perm, {
    title: 'Music library access',
    message: 'Metal P3 needs access to your music files to play them.',
    buttonPositive: 'Allow',
    buttonNegative: 'Deny',
  });

  return { granted: result === PermissionsAndroid.RESULTS.GRANTED, permission: perm };
}

export const MetalP3Media = {
  audioPermission: native.audioPermission,
  getPermissionsAsync: () => native.getPermissionsAsync(),
  requestPermissionsAsync,
  scanAudioAsync: (options?: ScanOptions) => native.scanAudioAsync(options),
  searchAsync: (query: string, limit?: number) => native.searchAsync(query, limit),
  getTrackAsync: (uri: string) => native.getTrackAsync(uri),
  getArtworkAsync: (uri: string) => native.getArtworkAsync(uri),
  getLyricsAsync: (uri: string) => native.getLyricsAsync(uri),
  getSyncedLyricsAsync: (uri: string) => native.getSyncedLyricsAsync(uri),
  getExtrasAsync: (uri: string) => native.getExtrasAsync(uri),
  deleteTracksAsync: (uris: string[]) => native.deleteTracksAsync(uris),
  deleteAlbumFolderAsync: (audioUris: string[]) => native.deleteAlbumFolderAsync(audioUris),
  checkTrackExistsAsync: (uri: string) => native.checkTrackExistsAsync(uri),
  downloadToMusicAsync: (url: string, folder: string, filename: string) =>
    native.downloadToMusicAsync(url, folder, filename),
  saveLrcSidecarAsync: (url: string, folder: string, filename: string) =>
    native.saveLrcSidecarAsync(url, folder, filename),
  savePlaylistManifestAsync: (slug: string, json: string) =>
    native.savePlaylistManifestAsync(slug, json),
  addMediaChangedListener: (listener: () => void) =>
    native.addListener('mediaChanged', listener),
};

export default MetalP3Media;
