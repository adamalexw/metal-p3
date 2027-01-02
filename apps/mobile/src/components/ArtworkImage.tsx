import { Image, type ImageContentFit, type ImageStyle } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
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

const MAX_LOAD_RETRIES = 2;

const RESIZE_TO_FIT: Record<NonNullable<ArtworkImageProps['resizeMode']>, ImageContentFit> = {
  cover: 'cover',
  contain: 'contain',
  stretch: 'fill',
  center: 'scale-down',
};

/**
 * Shares expo-image's memory+disk cache with every other artwork instance in
 * the app. No `transition`: expo-image drops the outgoing cover when its fade
 * ends, and fades stall while the screen is locked or the player is hidden.
 *
 * On Android, returning to the app after the OS has trimmed memory can leave
 * expo-image's Glide view blank (ExpoImageView.draw() clears recycled bitmaps
 * without re-triggering a load), and a failed load is never re-attempted for
 * an unchanged source.
 * Each foreground return and retry therefore gets a fresh native view.
 */
export default function ArtworkImage({
  uri,
  trackUri,
  style,
  resizeMode = 'cover',
  blurRadius,
  testID,
}: ArtworkImageProps) {
  const [generation, setGeneration] = useState(0);
  const retriesRef = useRef(0);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    retriesRef.current = 0;
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasBackground = appStateRef.current !== 'active';
      appStateRef.current = nextState;
      if (wasBackground && nextState === 'active' && uri) {
        retriesRef.current = 0;
        setGeneration((g) => g + 1);
      }
    });
    return () => sub.remove();
  }, [uri]);

  if (!uri) return null;

  return (
    <Image
      key={generation}
      source={{ uri }}
      style={style}
      contentFit={RESIZE_TO_FIT[resizeMode]}
      blurRadius={blurRadius}
      cachePolicy="memory-disk"
      testID={testID}
      onLoad={() => {
        retriesRef.current = 0;
        if (trackUri) {
          resetArtworkRetry(trackUri);
        }
      }}
      onError={() => {
        if (trackUri) {
          evictArtworkTheme(trackUri);
        }
        if (retriesRef.current < MAX_LOAD_RETRIES) {
          retriesRef.current += 1;
          setGeneration((g) => g + 1);
        }
      }}
    />
  );
}
