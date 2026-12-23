import { useFocusEffect } from 'expo-router';
import { CloudDownload, ListMusic, Music, RefreshCw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  useAnimatedScrollHandler,
  useSharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import BlurredBackdrop from '../../src/components/BlurredBackdrop';
import LibraryHeader, { LibraryHeaderSpacer } from '../../src/components/LibraryHeader';
import { listBottomPad } from '../../src/components/MiniPlayer';
import {
  clearRemoteTransferQueue,
  fetchTransferQueue,
  loadSyncServerUrl,
  saveSyncServerUrl,
  syncQueuedItems,
  type QueuedTransferItem,
  type SyncProgress,
  type SyncResult,
} from '../../src/lib/sync-service';
import { tw } from '../../src/lib/tw';
import { useHasCurrentTrack } from '../../src/lib/useNowPlayingState';

const cardStyle = {
  backgroundColor: 'rgba(255, 255, 255, 0.07)',
  borderColor: 'rgba(255, 255, 255, 0.1)',
  borderWidth: StyleSheet.hairlineWidth,
};

const rowDividerStyle = {
  borderTopWidth: StyleSheet.hairlineWidth,
  borderTopColor: 'rgba(255, 255, 255, 0.1)',
};

export default function SyncScreen() {
  const insets = useSafeAreaInsets();
  const hasCurrentTrack = useHasCurrentTrack();
  const scrollY = useSharedValue(0);

  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.value = event.contentOffset.y;
  });

  const [serverInput, setServerInput] = useState('');
  const [savedUrl, setSavedUrl] = useState('');
  const [items, setItems] = useState<QueuedTransferItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [lastResult, setLastResult] = useState<SyncResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const checkQueue = useCallback(async (urlToUse: string) => {
    if (!urlToUse) {
      setItems([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const queued = await fetchTransferQueue(urlToUse);
      setItems(queued);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      const stored = await loadSyncServerUrl();
      if (stored) {
        setServerInput(stored);
        setSavedUrl(stored);
        await checkQueue(stored);
      }
    })();
  }, [checkQueue]);

  useFocusEffect(
    useCallback(() => {
      if (savedUrl && !syncing) {
        void checkQueue(savedUrl);
      }
    }, [savedUrl, syncing, checkQueue]),
  );

  const handleSaveAndCheck = async () => {
    setError(null);
    setLastResult(null);
    const normalized = await saveSyncServerUrl(serverInput);
    setServerInput(normalized);
    setSavedUrl(normalized);
    if (normalized) {
      await checkQueue(normalized);
    } else {
      setItems([]);
    }
  };

  const handleSyncNow = async () => {
    const targetUrl = savedUrl || (await saveSyncServerUrl(serverInput));
    if (!targetUrl) {
      setError('Enter your PC Tailscale IP or hostname first.');
      return;
    }
    setSavedUrl(targetUrl);
    setServerInput(targetUrl);
    setSyncing(true);
    setError(null);
    setLastResult(null);
    setProgress(null);

    try {
      const res = await syncQueuedItems(targetUrl, (p) => setProgress(p));
      setLastResult(res);
      await checkQueue(targetUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncing(false);
      setProgress(null);
    }
  };

  const handleClearQueue = async () => {
    if (!savedUrl) return;
    setLoading(true);
    setError(null);
    try {
      await clearRemoteTransferQueue(savedUrl);
      setItems([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const headerStats = savedUrl
    ? items.length > 0
      ? `${items.length} ${items.length === 1 ? 'item' : 'items'} queued`
      : 'Up to date'
    : 'Connect via Tailscale';

  return (
    <View style={tw`flex-1 bg-black`}>
      <BlurredBackdrop />
      <LibraryHeader
        title="Sync from PC"
        stats={headerStats}
        topInset={insets.top}
        scrollY={scrollY}
      />

      <Animated.ScrollView
        style={tw`flex-1`}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          tw`px-4 gap-4`,
          { paddingBottom: listBottomPad(insets.bottom, hasCurrentTrack) },
        ]}
      >
        <LibraryHeaderSpacer topInset={insets.top} />

        <View style={[tw`rounded-2xl p-4 gap-3`, cardStyle]}>
          <Text style={tw`text-white font-bold text-base`}>PC API Address</Text>
          <Text style={tw`text-[#aaa] text-xs`}>
            Save your PC&apos;s Tailscale IP once (e.g. 100.x.y.z). Queued transfers will then sync automatically whenever this app is open.
          </Text>
          <View style={tw`flex-row items-center gap-2`}>
            <TextInput
              value={serverInput}
              onChangeText={setServerInput}
              placeholder="100.x.y.z:3333"
              placeholderTextColor="#666"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              onSubmitEditing={() => void handleSaveAndCheck()}
              style={[
                tw`flex-1 bg-[#222] text-white text-[15px] py-3 px-3.5 rounded-lg`,
                { minWidth: 0 },
              ]}
            />
            <Pressable
              onPress={() => void handleSaveAndCheck()}
              disabled={loading || syncing}
              style={[
                tw`py-3 px-4 rounded-lg items-center justify-center`,
                { backgroundColor: 'rgba(255, 255, 255, 0.14)' },
                (loading || syncing) && tw`opacity-40`,
              ]}
            >
              <Text style={tw`text-white font-semibold text-sm`}>Check</Text>
            </Pressable>
          </View>
        </View>

        {error ? (
          <View
            style={[
              tw`rounded-2xl p-3.5`,
              {
                backgroundColor: 'rgba(255, 69, 58, 0.14)',
                borderColor: 'rgba(255, 69, 58, 0.35)',
                borderWidth: StyleSheet.hairlineWidth,
              },
            ]}
          >
            <Text style={tw`text-[#ff6b6b] text-sm`}>{error}</Text>
          </View>
        ) : null}

        {lastResult ? (
          <View
            style={[
              tw`rounded-2xl p-3.5 gap-1`,
              {
                backgroundColor: 'rgba(52, 211, 153, 0.14)',
                borderColor: 'rgba(52, 211, 153, 0.35)',
                borderWidth: StyleSheet.hairlineWidth,
              },
            ]}
          >
            <Text style={tw`text-[#6ee7b7] font-semibold text-sm`}>
              Synced {lastResult.syncedTracks} {lastResult.syncedTracks === 1 ? 'track' : 'tracks'}
              {lastResult.syncedPlaylists > 0
                ? ` and ${lastResult.syncedPlaylists} ${lastResult.syncedPlaylists === 1 ? 'playlist' : 'playlists'}`
                : ''}
              .
            </Text>
            {lastResult.failed.length > 0 ? (
              <Text style={tw`text-[#fbbf24] text-xs`}>
                {lastResult.failed.length} failed: {lastResult.failed.map((f) => `${f.label} (${f.error})`).join(', ')}
              </Text>
            ) : null}
          </View>
        ) : null}

        {syncing && progress ? (
          <View style={[tw`rounded-2xl p-4 gap-2`, cardStyle]}>
            <View style={tw`flex-row items-center gap-2.5`}>
              <ActivityIndicator color="#ffffff" size="small" />
              <Text style={tw`text-white font-semibold text-sm`}>
                Syncing {progress.completed + 1} of {progress.total}
              </Text>
            </View>
            <Text style={tw`text-[#aaa] text-xs`} numberOfLines={1}>
              {progress.currentLabel}
            </Text>
          </View>
        ) : null}

        <View style={[tw`rounded-2xl p-4 gap-3`, cardStyle]}>
          <View style={tw`flex-row items-center justify-between`}>
            <Text style={tw`text-white font-bold text-base`}>
              Queued Transfers ({items.length})
            </Text>
            <View style={tw`flex-row items-center gap-3`}>
              {savedUrl ? (
                <Pressable
                  onPress={() => void checkQueue(savedUrl)}
                  disabled={loading || syncing}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Refresh queue"
                >
                  <RefreshCw size={16} color="#bbb" strokeWidth={2.25} />
                </Pressable>
              ) : null}
              {items.length > 0 ? (
                <Pressable
                  onPress={() => void handleClearQueue()}
                  disabled={loading || syncing}
                  style={tw`flex-row items-center gap-1`}
                  hitSlop={8}
                >
                  <Trash2 size={14} color="#ff453a" />
                  <Text style={tw`text-[#ff453a] text-xs font-semibold`}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {loading ? (
            <View style={tw`py-6 items-center`}>
              <ActivityIndicator color="#ffffff" />
            </View>
          ) : items.length === 0 ? (
            <Text style={tw`text-[#888] text-sm py-1`}>
              No queued items. Tap Transfer on any album, track, or playlist in the web app while on Tailscale, then refresh here to sync.
            </Text>
          ) : (
            <View style={tw`gap-2`}>
              <Pressable
                onPress={() => void handleSyncNow()}
                disabled={syncing}
                style={[
                  tw`bg-[#1f6feb] rounded-xl py-3 px-4 flex-row items-center justify-center gap-2 mb-1`,
                  syncing && tw`opacity-50`,
                ]}
              >
                <CloudDownload size={18} color="#ffffff" />
                <Text style={tw`text-white font-bold text-[15px]`}>
                  {syncing ? 'Syncing…' : `Sync ${items.length} ${items.length === 1 ? 'Item' : 'Items'}`}
                </Text>
              </Pressable>

              {items.map((item) => (
                <View
                  key={item.id}
                  style={[tw`flex-row items-center gap-3 py-2.5`, rowDividerStyle]}
                >
                  {item.type === 'track' ? (
                    <Music size={16} color="#999" />
                  ) : (
                    <ListMusic size={16} color="#999" />
                  )}
                  <View style={tw`flex-1`}>
                    <Text style={tw`text-white text-[15px]`} numberOfLines={1}>
                      {item.type === 'track' ? item.filename : item.manifest.name}
                    </Text>
                    <Text style={tw`text-[#999] text-xs mt-0.5`} numberOfLines={1}>
                      {item.type === 'track'
                        ? `${item.folder}${item.hasLrc ? ' · +lyrics' : ''}`
                        : `Playlist · ${item.manifest.tracks.length} tracks`}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>
      </Animated.ScrollView>
    </View>
  );
}
