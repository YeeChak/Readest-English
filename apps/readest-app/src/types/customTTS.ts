/**
 * A user-configured speech service.
 * Its voices join the Read Aloud voice picker as one group; synced as the
 * `custom_tts` replica kind with `apiKey` encrypted.
 */
export interface CustomTTSService {
  id: string;
  name: string;
  /** e.g. https://api.openai.com/v1 */
  baseUrl: string;
  protocol?: 'auto' | 'openai' | 'azure' | 'elevenlabs' | 'fish' | 'mimo' | 'kokoro' | 'piper';
  headers?: Record<string, string>;
  region?: string;
  defaultRate?: number;
  defaultPitch?: number;
  maxConcurrency?: number;
  lookaheadSegments?: number;
  localOnly?: boolean;
  apiKey?: string;
  model: string;
  /** Style instructions for models that take them (e.g. gpt-4o-mini-tts). */
  instructions?: string;
  /** Audio format to request; unset means MP3. 'none' sends no format, for
   * services that only produce their own default (often WAV). */
  responseFormat?: 'mp3' | 'opus' | 'wav' | 'none';
  /** Comma-separated voice names, used instead of asking the service, for
   * services that can't list their voices (e.g. Gemini behind a gateway). */
  voices?: string;
  disabled?: boolean;
  addedAt: number;
  updatedAt: number;
  deletedAt?: number;
  reincarnation?: string;
  lastSeenCipher?: Record<string, string>;
}

export function speechPreference(key: 'pitch' | 'lookahead', value?: number) {
  const fallback = key === 'pitch' ? 1 : 3;
  try {
    const name = 'readest:tts:' + key;
    if (value !== undefined) localStorage.setItem(name, String(value));
    const saved = Number(localStorage.getItem(name) ?? fallback);
    return Number.isFinite(saved)
      ? key === 'pitch'
        ? Math.max(0.5, Math.min(2, saved))
        : Math.max(0, Math.min(8, Math.floor(saved)))
      : fallback;
  } catch {
    return fallback;
  }
}
