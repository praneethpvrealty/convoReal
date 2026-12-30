import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useMemo } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { formatDuration } from '@/lib/attachments';
import { haptic } from '@/lib/haptics';
import { mediaSource } from '@/lib/media-source';
import { useTheme } from '@/lib/theme';
import { mediaFileMissing, useMediaFile } from '@/lib/use-media-file';
import {
  playedBars,
  voiceProgress,
  voiceWaveform,
} from '@shared/lib/conversations/voice-waveform';

/**
 * A playable voice note or audio clip.
 *
 * Inbound audio came through the thread as an icon and the word "audio",
 * which is not something an agent can act on — the whole point of a
 * voice note is that it is faster than reading. Playback uses the same
 * source resolver the rest of the thread uses, so an inbound clip is
 * downloaded through the auth-gated Meta proxy and an outbound one
 * streams straight off public storage.
 */
export function AudioBubble({
  mediaUrl,
  outgoing,
}: {
  mediaUrl: string;
  outgoing: boolean;
}) {
  const { colors, fonts: f } = useTheme();
  const resolved = useMemo(() => mediaSource(mediaUrl), [mediaUrl]);
  const proxied = useMediaFile(
    resolved?.kind === 'proxy' ? resolved.path : null
  );

  const source = !resolved
    ? null
    : resolved.kind === 'public'
      ? { uri: resolved.uri }
      : proxied.data
        ? { uri: proxied.data }
        : null;
  const failed = !resolved || proxied.isError;

  const ensurePlayable = () => {
    if (!proxied.data || !mediaFileMissing(proxied.data)) return true;
    void proxied.refetch();
    return false;
  };

  const meta = outgoing ? colors.outgoingMeta : colors.textMuted;
  const accent = outgoing ? colors.outgoingText : colors.primary;

  if (failed) {
    return (
      <View style={styles.row}>
        <Ionicons name="alert-circle-outline" size={18} color={meta} />
        <Text style={{ fontSize: 12.5, color: meta }}>Audio unavailable</Text>
      </View>
    );
  }

  if (!source) {
    return (
      <View style={styles.row}>
        <ActivityIndicator size="small" color={meta} />
        <Text style={{ fontSize: 12.5, color: meta }}>Loading…</Text>
      </View>
    );
  }

  return (
    <AudioPlayerRow
      key={proxied.dataUpdatedAt}
      source={source}
      seed={mediaUrl}
      accent={accent}
      meta={meta}
      bold={f.semibold}
      ensurePlayable={ensurePlayable}
    />
  );
}

/** Split out so the player hook is only mounted once there is a real
 *  source — expo-audio has no notion of "not yet". */
function AudioPlayerRow({
  source,
  seed,
  accent,
  meta,
  bold,
  ensurePlayable,
}: {
  source: { uri: string };
  seed: string;
  accent: string;
  meta: string;
  bold: string;
  ensurePlayable: () => boolean;
}) {
  const player = useAudioPlayer(source, { updateInterval: 150 });
  const status = useAudioPlayerStatus(player);
  const bars = useMemo(() => voiceWaveform(seed), [seed]);

  const playing = status.playing;
  const durationMs = (status.duration ?? 0) * 1000;
  const positionMs = (status.currentTime ?? 0) * 1000;
  const played = playedBars(voiceProgress(positionMs, durationMs), bars.length);

  function toggle() {
    haptic.tap();
    if (playing) {
      player.pause();
      return;
    }
    if (!ensurePlayable()) return;
    // A clip played to the end stays parked there; without the rewind
    // the second tap plays nothing.
    if (
      status.didJustFinish ||
      (durationMs > 0 && positionMs >= durationMs - 150)
    ) {
      player.seekTo(0);
    }
    player.play();
  }

  return (
    <Pressable
      onPress={toggle}
      style={styles.row}
      accessibilityRole="button"
      accessibilityLabel={playing ? 'Pause voice note' : 'Play voice note'}
    >
      <Ionicons
        name={playing ? 'pause-circle' : 'play-circle'}
        size={30}
        color={accent}
      />
      <View style={{ flex: 1, gap: 5 }}>
        <View style={styles.wave}>
          {bars.map((height, index) => (
            <View
              key={index}
              style={[
                styles.bar,
                { height: Math.max(3, Math.round(height * WAVE_HEIGHT)) },
                index < played
                  ? { backgroundColor: accent }
                  : { backgroundColor: meta, opacity: 0.45 },
              ]}
            />
          ))}
        </View>
        <Text style={{ fontSize: 10.5, fontFamily: bold, color: meta }}>
          {formatDuration(positionMs > 0 ? positionMs : durationMs)}
        </Text>
      </View>
    </Pressable>
  );
}

const WAVE_HEIGHT = 22;

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 190,
    paddingVertical: 2,
  },
  wave: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: WAVE_HEIGHT,
  },
  bar: {
    flex: 1,
    maxWidth: 3,
    borderRadius: 1.5,
  },
});
