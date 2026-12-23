import { CheckCircle2, CloudDownload } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getSyncState, subscribeSyncState, type SyncState } from '../lib/sync-service';
import { tw } from '../lib/tw';

export default function SyncBanner() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<SyncState>(() => getSyncState());

  useEffect(() => {
    setState(getSyncState());
    return subscribeSyncState(setState);
  }, []);

  if (!state.syncing && !state.lastResult) {
    return null;
  }

  const summary = state.lastResult
    ? (() => {
        const parts: string[] = [];
        if (state.lastResult.syncedTracks > 0) {
          parts.push(
            `${state.lastResult.syncedTracks} ${state.lastResult.syncedTracks === 1 ? 'track' : 'tracks'}`,
          );
        }
        if (state.lastResult.syncedPlaylists > 0) {
          parts.push(
            `${state.lastResult.syncedPlaylists} ${state.lastResult.syncedPlaylists === 1 ? 'playlist' : 'playlists'}`,
          );
        }
        if (parts.length > 0) {
          return `Synced ${parts.join(' & ')}`;
        }
        if (state.lastResult.failed.length > 0) {
          return `Sync failed (${state.lastResult.failed.length})`;
        }
        return null;
      })()
    : null;

  if (!state.syncing && !summary) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      style={[
        tw`absolute left-4 right-4 z-50 items-center`,
        { top: insets.top + 8 },
      ]}
    >
      <View
        style={[
          tw`flex-row items-center gap-2.5 px-4 py-2.5 rounded-full max-w-full`,
          {
            backgroundColor: 'rgba(20, 20, 20, 0.94)',
            borderColor: state.syncing
              ? 'rgba(31, 111, 235, 0.55)'
              : 'rgba(52, 211, 153, 0.5)',
            borderWidth: StyleSheet.hairlineWidth,
          },
        ]}
      >
        {state.syncing ? (
          <>
            <ActivityIndicator size="small" color="#58a6ff" />
            <CloudDownload size={15} color="#58a6ff" />
            <Text style={tw`text-white text-xs font-semibold shrink`} numberOfLines={1}>
              {state.progress
                ? `Syncing ${Math.min(state.progress.completed + 1, state.progress.total)}/${state.progress.total} · ${state.progress.currentLabel}`
                : 'Syncing from PC…'}
            </Text>
          </>
        ) : (
          <>
            <CheckCircle2 size={15} color="#6ee7b7" />
            <Text style={tw`text-[#6ee7b7] text-xs font-semibold`} numberOfLines={1}>
              {summary}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}
