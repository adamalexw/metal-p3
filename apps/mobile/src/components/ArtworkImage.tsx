import { Image, type ImageContentFit, type ImageStyle } from 'expo-image';
import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus, type StyleProp } from 'react-native';
import { evictArtworkTheme } from '../theme/useArtworkTheme';
import { resetArtworkRetry } from '../lib/useTrackArtwork';

interface ArtworkImageProps {
  uri: string | null;
  trackUri?: string | null;
  style?: StyleProp<ImageStyle>;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  blurRadius?: number;
  testID?: string;
}

const TRANSITION_MS = 220;

const RESIZE_TO_FIT: Record<NonNullable<ArtworkImageProps['resizeMode']>, ImageContentFit> = {
  cover: 'cover',
  contain: 'contain',
  stretch: 'fill',
  center: 'scale-down',
};

/**
 * Crossfades into the new artwork via expo-image's built-in transition,
 * sharing its memory+disk cache with every other artwork instance in the app.
 * Each unique uri animates in once; cached uris start fully visible.
 *
 * On Android, returning to the app after the OS has trimmed memory can leave
 * expo-image's Glide view blank (ExpoImageView.draw() clears recycled bitmaps
 * without re-triggering a load, and transitions started while stopped can
 * stall). Reloading on background → active recovers the bitmap from disk.
 */
export default function ArtworkImage({
  uri,
  trackUri,
  style,
  resizeMode = 'cover',
  blurRadius,
  testID,
}: ArtworkImageProps) {
  const imageRef = useRef<Image>(null);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasBackground = appStateRef.current !== 'active';
      appStateRef.current = nextState;
      if (wasBackground && nextState === 'active' && uri) {
        void imageRef.current?.reloadAsync?.().catch(() => undefined);
      }
    });
    return () => sub.remove();
  }, [uri]);

  if (!uri) return null;

  return (
    <Image
      ref={imageRef}
      source={{ uri }}
      style={style}
      contentFit={RESIZE_TO_FIT[resizeMode]}
      transition={TRANSITION_MS}
      blurRadius={blurRadius}
      cachePolicy="memory-disk"
      testID={testID}
      onLoad={() => {
        if (trackUri) {
          resetArtworkRetry(trackUri);
        }
      }}
      onError={() => {
        if (trackUri) {
          evictArtworkTheme(trackUri);
        }
      }}
    />
  );
}
