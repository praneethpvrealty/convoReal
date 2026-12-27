import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
} from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import { apiResponse } from './api';

const MUTE_KEY = 'copilot-live-muted';
const SPEECH_TIMEOUT_MS = 20_000;

let player: AudioPlayer | null = null;
let clip: File | null = null;
let request: AbortController | null = null;

export async function readLiveMuted(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(MUTE_KEY)) === '1';
  } catch {
    return false;
  }
}

export function saveLiveMuted(muted: boolean): void {
  AsyncStorage.setItem(MUTE_KEY, muted ? '1' : '0').catch(() => {});
}

export function stopSpeaking(): void {
  request?.abort();
  request = null;
  const playing = player;
  const file = clip;
  player = null;
  clip = null;
  try {
    playing?.remove();
  } catch {}
  try {
    if (file?.exists) file.delete();
  } catch {}
}

export async function speakAloud(text: string): Promise<void> {
  stopSpeaking();
  if (AppState.currentState !== 'active') return;
  const mine = new AbortController();
  request = mine;
  try {
    const response = await apiResponse('/api/copilot/speak', {
      method: 'POST',
      body: JSON.stringify({ text }),
      signal: mine.signal,
      timeoutMs: SPEECH_TIMEOUT_MS,
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (mine.signal.aborted || !bytes.length) return;
    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: false,
    });
    if (mine.signal.aborted || AppState.currentState !== 'active') return;
    const file = new File(Paths.cache, `helper-live-${Date.now()}.wav`);
    file.writeSync(bytes);
    const next = createAudioPlayer({ uri: file.uri });
    clip = file;
    player = next;
    next.addListener('playbackStatusUpdate', (status) => {
      if (status.didJustFinish && player === next) stopSpeaking();
    });
    next.play();
  } catch {}
}
