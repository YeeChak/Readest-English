import { azureEndpoint, azureRequest, azureVoices } from './azureSpeech';
import { PrefetchPool } from './prefetchPool';
import type { PrefetchOptions, TTSLane } from './types';
// The user's own speech services (OpenAI, Kokoro-FastAPI, SiliconFlow,
// LocalAI, Xiaomi MiMo, Fish Audio, ElevenLabs, ...) as one SpeechProvider.
// OpenAI-compatible services use POST {baseUrl}/audio/speech; Xiaomi MiMo uses
// chat completions, and Fish Audio and ElevenLabs their own timestamped
// routes, with their key, straight from the device. Every configured service
// lives behind this one provider; a voice id is `<service id>:<voice>`, so a
// request routes to the service the picked voice belongs to. Only Fish and
// ElevenLabs return word timings; the others highlight sentences.

import type { TTSWordBoundary } from '@/libs/edgeTTS';
import { getAIFetch } from '@/services/ai/utils/httpFetch';
import type { CustomTTSService } from '@/types/customTTS';
import { MULTILINGUAL_LANG, type TTSVoice, type TTSVoicesGroup } from '../types';
import {
  type SpeechProvider,
  SpeechSynthesisFatalError,
  SpeechSynthesisPermanentError,
  type SpeechSynthesisRequest,
  type SpeechSynthesisResult,
} from './types';

export const CUSTOM_TTS_PROVIDER_ID = 'custom-tts';

export const OPENAI_TTS_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
];

// How long a service gets to list its voices before the standard names stand in.
const VOICE_LIST_TIMEOUT_MS = 5000;

// Xiaomi MiMo has no /audio/voices endpoint; its preset voices are fixed.
// https://github.com/XiaomiMiMo/MiMo-Skills/tree/main/skills/mimo-v2-5-tts
const MIMO_VOICES: ListedVoice[] = [
  ...['冰糖', '茉莉', '苏打', '白桦'].map((name) => ({ name, lang: 'zh-CN' })),
  ...['Mia', 'Chloe', 'Milo', 'Dean'].map((name) => ({ name, lang: 'en-US' })),
];

// MiMo serves speech only from chat completions, so any service on its host
// (whatever the model) uses them; a proxy elsewhere keeps the OpenAI route.
export const isMiMoService = (service: Pick<CustomTTSService, 'baseUrl' | 'protocol'>): boolean => {
  if (service.protocol && service.protocol !== 'auto') return service.protocol === 'mimo';
  try {
    return /(^|\.)xiaomimimo\.com$/.test(new URL(service.baseUrl).hostname);
  } catch {
    return false;
  }
};

// Fish Audio's own voices, offered when none are typed: its OpenAI route
// refuses OpenAI's names, and it has no /audio/voices. Its models speak any
// language in any voice.
const FISH_VOICES: ListedVoice[] = [
  { name: '933563129e564b19a115bedd57b7406a', label: 'Sarah' },
  { name: 'bf322df2096a46f18c579d0baa36f41d', label: 'Adrian' },
  { name: '536d3a5e000945adb7038665781a4aca', label: 'Ethan' },
  { name: 'b347db033a6549378b48d00acb0d06cd', label: 'Selene' },
].map((voice) => ({ ...voice, lang: MULTILINGUAL_LANG }));

// Fish's OpenAI route returns audio only; its own route also times each word,
// so any service on its host uses that one.
export const isFishService = (service: Pick<CustomTTSService, 'baseUrl' | 'protocol'>): boolean => {
  if (service.protocol && service.protocol !== 'auto') return service.protocol === 'fish';
  try {
    return /(^|\.)fish\.audio$/.test(new URL(service.baseUrl).hostname);
  } catch {
    return false;
  }
};

// ElevenLabs has no OpenAI route; its own one times every character, so any
// service on its host (or a regional one) uses that.
export const isElevenLabsService = (
  service: Pick<CustomTTSService, 'baseUrl' | 'protocol'>,
): boolean => {
  if (service.protocol && service.protocol !== 'auto') return service.protocol === 'elevenlabs';
  try {
    return /(^|\.)elevenlabs\.io$/.test(new URL(service.baseUrl).hostname);
  } catch {
    return false;
  }
};

// Statuses that no later request can get past (bad key, wrong URL or model).
const FATAL_STATUSES = new Set([401, 403, 404]);
// Statuses worth retrying; any other 4xx is about this sentence.
const TRANSIENT_STATUSES = new Set([408, 409, 425, 429]);

export const customVoiceId = (serviceId: string, voice: string) => `${serviceId}:${voice}`;

// A base URL pasted with the endpoint on it (`…/v1/audio/speech`) works too.
const endpoint = (service: CustomTTSService, path: string) =>
  `${service.baseUrl.replace(/(\/audio\/(speech|voices))?\/*$/, '')}${path}`;

const nativeBase = (s: CustomTTSService) =>
  s.protocol && s.protocol !== 'auto'
    ? s.baseUrl.replace(/(?:\/v1)?\/*$/, '')
    : new URL(s.baseUrl).origin;
export const speechEndpoint = (s: CustomTTSService, voice = '{voice_id}') => {
  if (s.protocol === 'azure') return azureEndpoint(s);
  if (s.protocol === 'piper') return s.baseUrl;
  if (isMiMoService(s)) return nativeBase(s) + '/v1/chat/completions';
  if (isFishService(s)) return nativeBase(s) + '/v1/tts/stream/with-timestamp';
  if (isElevenLabsService(s))
    return nativeBase(s) + '/v1/text-to-speech/' + voice + '/with-timestamps';
  return endpoint(s, '/audio/speech');
};
const voicesEndpoint = (s: CustomTTSService) =>
  s.protocol === 'azure'
    ? azureEndpoint(s, true)
    : s.protocol === 'piper'
      ? endpoint(s, '/voices')
      : isElevenLabsService(s)
        ? nativeBase(s) + '/v1/voices'
        : endpoint(s, '/audio/voices');

export function validEndpoint(url: string, localOnly = false) {
  try {
    const { protocol, hostname } = new URL(url);
    return (
      /^https?:$/.test(protocol) &&
      (!localOnly ||
        /^(localhost|\[::1\]|(?:127|10)\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(
          hostname,
        ))
    );
  } catch {
    return false;
  }
}
const authHeaders = (s: CustomTTSService): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (s.apiKey) {
    if (s.protocol === 'azure') headers['Ocp-Apim-Subscription-Key'] = s.apiKey;
    else if (isElevenLabsService(s)) headers['xi-api-key'] = s.apiKey;
    else headers['Authorization'] = 'Bearer ' + s.apiKey;
  }
  for (const [key, value] of Object.entries(s.headers ?? {})) {
    if (
      !/^[\w-]+$/.test(key) ||
      /^(?:content-type|content-length|host|cookie|connection|__proto__)$/i.test(key) ||
      /[\r\n]/.test(value)
    )
      continue;
    const prev = Object.keys(headers).find((k) => k.toLowerCase() === key.toLowerCase());
    if (prev) delete headers[prev];
    headers[key] = value;
  }
  return headers;
};

interface ListedVoice {
  /** The voice sent to the service. */
  name: string;
  lang?: string;
  /** What the picker shows, when the service names the voice apart from its id. */
  label?: string;
}

// Kokoro names a voice by language and gender (`zf_xiaobei`: Mandarin, female).
const KOKORO_LANGS: Record<string, string> = {
  a: 'en-US',
  b: 'en-GB',
  e: 'es-ES',
  f: 'fr-FR',
  h: 'hi-IN',
  i: 'it-IT',
  j: 'ja-JP',
  p: 'pt-BR',
  z: 'zh-CN',
};

// A Kokoro name's gender letter; other services do not say.
const voiceGender = ({ name }: ListedVoice): TTSVoice['gender'] => {
  const letter = name.match(/^[a-z]([fm])_/)?.[1];
  return letter ? (letter === 'f' ? 'female' : 'male') : undefined;
};

// A voice's language: the one the service states, else the one a Kokoro name
// carries, else any (OpenAI's voices speak every language).
const voiceLang = ({ name, lang }: ListedVoice): string =>
  lang ?? (/^[a-z][fm]_/.test(name) ? KOKORO_LANGS[name[0]!] : undefined) ?? MULTILINGUAL_LANG;

// `{ voices: [...] }` of names (Kokoro-FastAPI) or of `{ id, name, lang }`
// objects (`language` also read; ElevenLabs' id is `voice_id`). An object's id
// is spoken with, its name shown.
const parseVoiceList = (body: unknown): ListedVoice[] => {
  const list = (body as { voices?: unknown } | null)?.voices;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item: unknown) => {
    if (typeof item === 'number') return [{ name: String(item) }];
    if (typeof item === 'string') return [{ name: item }];
    const { id, voice_id, name, lang, language } = (item ?? {}) as Record<string, unknown>;
    const voice = [typeof id === 'number' ? String(id) : id, voice_id, name].find(
      (v): v is string => typeof v === 'string',
    );
    if (!voice) return [];
    const stated = typeof lang === 'string' ? lang : typeof language === 'string' ? language : '';
    const label = typeof name === 'string' && name.trim() ? name.trim() : undefined;
    return [{ name: voice, ...(stated && { lang: stated }), ...(label && { label }) }];
  });
};

const STANDARD_VOICES: ListedVoice[] = OPENAI_TTS_VOICES.map((name) => ({ name }));

// ElevenLabs knows none of OpenAI's names; its premade voices speak for any
// account, so they stand in when its list can't be read (a key without access
// to voices, offline).
const ELEVENLABS_VOICES: ListedVoice[] = [
  { name: 'EXAVITQu4vr4xnSDxMaL', label: 'Sarah - Mature, Reassuring, Confident' },
  { name: 'JBFqnCBsd6RMkjVDRZzb', label: 'George - Warm, Captivating Storyteller' },
  { name: 'Xb7hH8MSUJpSbSDYk0k2', label: 'Alice - Clear, Engaging Educator' },
  { name: 'nPczCjzI2devNBz1zQrb', label: 'Brian - Deep, Resonant and Comforting' },
];

const standardVoices = (service: CustomTTSService) =>
  service.protocol === 'azure'
    ? azureVoices
    : service.protocol === 'piper'
      ? [{ name: '0' }]
      : service.protocol === 'kokoro'
        ? [{ name: 'af_heart' }, { name: 'zf_xiaobei' }]
        : isElevenLabsService(service)
          ? ELEVENLABS_VOICES
          : STANDARD_VOICES;

// GET {baseUrl}/audio/voices. OpenAI itself has no such endpoint, so a service
// without one (404, 405) or that answers without a list gets its standard
// voices. Null when the request failed (timed out, unreachable, busy, rate
// limited, not JSON): the list is unknown.
const requestVoiceList = async (
  service: CustomTTSService,
  signal?: AbortSignal,
): Promise<ListedVoice[] | null> => {
  // A timer rather than AbortSignal.timeout: tauriFetch rejects unhandled when
  // a finished request is aborted.
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, VOICE_LIST_TIMEOUT_MS);
  try {
    const url = voicesEndpoint(service);
    if (!validEndpoint(url, service.localOnly)) return null;
    const res = await getAIFetch()(url, {
      ...(service.localOnly && { redirect: 'error' }),
      headers: authHeaders(service),
      signal: controller.signal,
    });
    if (!res.ok) return res.status === 404 || res.status === 405 ? standardVoices(service) : null;
    const data = await res.json();
    const voices =
      service.protocol === 'azure' && Array.isArray(data)
        ? data.flatMap((v) =>
            typeof v?.ShortName === 'string'
              ? [
                  {
                    name: v.ShortName,
                    lang: v.ShortName.includes('Multilingual') ? undefined : v.Locale,
                  },
                ]
              : [],
          )
        : parseVoiceList(Array.isArray(data) ? { voices: data } : data);
    return voices.length ? voices : standardVoices(service);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
};

// The list each service last gave on this device, so a failed request still
// offers that service's own voices, the reader's choice among them, rather
// than OpenAI's (#7974).
const SAVED_VOICES_KEY = 'readest-custom-tts-voices';
type SavedVoices = Record<string, { baseUrl: string; voices: ListedVoice[] }>;

const readSavedVoices = (): SavedVoices => {
  try {
    return JSON.parse(localStorage.getItem(SAVED_VOICES_KEY) ?? '{}') as SavedVoices;
  } catch {
    return {};
  }
};

const discoveryKey = (s: CustomTTSService) =>
  !s.protocol || s.protocol === 'auto'
    ? s.baseUrl
    : JSON.stringify([s.protocol, s.baseUrl, s.region]);
const savedVoices = (service: CustomTTSService): ListedVoice[] | null => {
  const saved = readSavedVoices()[service.id];
  return saved?.baseUrl === discoveryKey(service) ? saved.voices : null;
};

const saveVoices = (service: CustomTTSService, voices: ListedVoice[]) => {
  try {
    const saved = readSavedVoices();
    saved[service.id] = { baseUrl: discoveryKey(service), voices };
    localStorage.setItem(SAVED_VOICES_KEY, JSON.stringify(saved));
  } catch {
    // No storage here: the list just isn't remembered.
  }
};

// MiMo chat completions wraps the generated MP3 in a Base64 audio.data field.
const decodeMiMoAudio = async (res: Response): Promise<ArrayBuffer> => {
  const body = (await res.json()) as {
    choices?: { message?: { audio?: { data?: unknown } } }[];
  };
  const data = body.choices?.[0]?.message?.audio?.data;
  const binary = atob(typeof data === 'string' ? data : '');
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  if (!bytes.length) throw new Error('MiMo returned no audio data');
  return bytes.buffer;
};

const TICKS_PER_SECOND = 10_000_000;

interface FishEvent {
  audio_base64?: string;
  chunk_seq?: number;
  chunk_audio_offset_sec?: number;
  alignment?: { segments?: { text: string; start: number; end: number }[] } | null;
}

const straightApostrophes = (text: string) => text.replace(/[‘’ʼ]/g, "'");

// Fish streams Server-Sent Events, each with a Base64 piece of the MP3 and,
// for the text chunk it belongs to (`chunk_seq`), every word timed so far, in
// seconds from that chunk's start (`chunk_audio_offset_sec`).
const decodeFishStream = async (res: Response, text: string): Promise<SpeechSynthesisResult> => {
  let binary = '';
  const words = new Map<number, TTSWordBoundary[]>();
  for (const line of (await res.text()).split('\n')) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    const event = JSON.parse(payload) as FishEvent;
    if (event.audio_base64) binary += atob(event.audio_base64);
    const segments = event.alignment?.segments;
    if (!segments) continue;
    const at = event.chunk_audio_offset_sec ?? 0;
    // A later snapshot of a chunk holds all of its words: it replaces the last.
    words.set(
      event.chunk_seq ?? 0,
      segments.map(({ text, start, end }) => ({
        text,
        offset: Math.round((at + start) * TICKS_PER_SECOND),
        duration: Math.round((end - start) * TICKS_PER_SECOND),
      })),
    );
  }
  if (!binary) throw new Error('Fish Audio returned no audio');
  const audio = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  // Fish writes a curly apostrophe straight (`can’t` as `can't`), so each word
  // is found in the text sent and spelled as there, to match the book.
  const sent = straightApostrophes(text);
  let cursor = 0;
  const boundaries = [...words.values()].flat().map((word) => {
    const at = sent.indexOf(straightApostrophes(word.text), cursor);
    if (at < 0) return word;
    cursor = at + word.text.length;
    return { ...word, text: text.slice(at, cursor) };
  });
  return { audio: audio.buffer, boundaries };
};

interface ElevenLabsTimedSpeech {
  audio_base64?: string;
  alignment?: {
    characters: string[];
    character_start_times_seconds: number[];
    character_end_times_seconds: number[];
  } | null;
}

// ElevenLabs answers with the whole MP3 in Base64 and the start and end of
// each character of the text, in seconds. A word runs from its first
// character's start to its last one's end; Intl.Segmenter finds the words,
// also in text written without spaces.
const decodeElevenLabs = async (res: Response, text: string): Promise<SpeechSynthesisResult> => {
  const { audio_base64, alignment } = (await res.json()) as ElevenLabsTimedSpeech;
  const binary = atob(audio_base64 ?? '');
  if (!binary) throw new Error('ElevenLabs returned no audio');
  const audio = Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer;
  if (!alignment || !('Segmenter' in Intl)) return { audio, boundaries: [] };
  const { characters, character_start_times_seconds: starts } = alignment;
  const ends = alignment.character_end_times_seconds;
  // The character each UTF-16 unit of the text belongs to.
  const owner = characters.flatMap((c, i) => Array<number>(c.length).fill(i));
  // Words are spelled as in the text sent when ElevenLabs' copy lines up with
  // it, in case it writes a curly apostrophe straight, as Fish does.
  const spoken = characters.join('');
  const source = spoken.length === text.length ? text : spoken;
  const words = new Intl.Segmenter(undefined, { granularity: 'word' }).segment(source);
  const boundaries = [...words].flatMap(({ segment, index, isWordLike }) => {
    if (!isWordLike) return [];
    const first = owner[index]!;
    const last = owner[index + segment.length - 1]!;
    return [
      {
        text: segment,
        offset: Math.round(starts[first]! * TICKS_PER_SECOND),
        duration: Math.round((ends[last]! - starts[first]!) * TICKS_PER_SECOND),
      },
    ];
  });
  return { audio, boundaries };
};

const abortError = () => new DOMException('Aborted', 'AbortError');

const fourCC = (bytes: Uint8Array, at: number) =>
  String.fromCharCode(...bytes.subarray(at, at + 4));

const isWav = (bytes: Uint8Array) =>
  bytes.length >= 12 && fourCC(bytes, 0) === 'RIFF' && fourCC(bytes, 8) === 'WAVE';

// Some proxies (LiteLLM with Gemini TTS) take a service's whole WAV file for
// raw PCM and wrap it in a WAV of their own. Players then read the inner
// header and whatever follows its audio (Gemini's C2PA provenance manifest)
// as samples: a click before every sentence and static after it. The inner
// file is the service's own and intact, so it is the one to play.
const unwrapNestedWav = (audio: ArrayBuffer): ArrayBuffer => {
  const bytes = new Uint8Array(audio);
  if (!isWav(bytes)) return audio;
  const view = new DataView(audio);
  for (let at = 12; at + 8 <= bytes.length; ) {
    const size = view.getUint32(at + 4, true);
    const start = at + 8;
    if (fourCC(bytes, at) === 'data') {
      const inner = bytes.subarray(start, start + size);
      if (!isWav(inner)) return audio;
      const innerLength = 8 + new DataView(inner.buffer, inner.byteOffset).getUint32(4, true);
      return inner.slice(0, innerLength).buffer;
    }
    at = start + size + (size & 1);
  }
  return audio;
};

export class OpenAICompatibleSpeechProvider implements SpeechProvider {
  readonly id = CUSTOM_TTS_PROVIDER_ID;
  readonly label = 'Custom TTS';
  readonly cacheable = true;

  // `getServices`: the enabled services, read on every call so edits apply
  // without restarting Read Aloud.
  constructor(readonly getServices: () => CustomTTSService[]) {}

  async init(): Promise<boolean> {
    return this.getServices().length > 0;
  }

  // Each service's list once known in this session. A service whose request
  // failed with no list saved is asked again on the next call (the voice list
  // opening), so a timeout as Read Aloud starts doesn't leave OpenAI's voices
  // standing in for the whole session.
  #lists = new Map<string, ListedVoice[]>();

  // The voices a service offers: the names typed for it, else the list it gives.
  async #serviceVoices(service: CustomTTSService, signal?: AbortSignal): Promise<ListedVoice[]> {
    const typed = service.voices?.split(',').flatMap((name) => name.trim() || []);
    if (typed?.length) return typed.map((name) => ({ name }));
    if (isMiMoService(service)) return MIMO_VOICES;
    if (isFishService(service)) return FISH_VOICES;
    const key = JSON.stringify([
      service.id,
      service.baseUrl,
      service.protocol,
      service.region,
      service.updatedAt,
    ]);
    const known = this.#lists.get(key);
    if (known) return known;
    const listed = await requestVoiceList(service, signal);
    signal?.throwIfAborted();
    if (listed) saveVoices(service, listed);
    const voices = listed ?? savedVoices(service);
    if (!voices) return standardVoices(service);
    this.#lists.set(key, voices);
    return voices;
  }

  async getAllVoices(signal?: AbortSignal): Promise<TTSVoice[]> {
    if (!(await this.init())) return [];
    const services = this.getServices();
    const lists = await Promise.all(
      services.map((service) => this.#serviceVoices(service, signal)),
    );
    return services.flatMap((service, i) =>
      lists[i]!.map((voice) => {
        const gender = voiceGender(voice);
        return {
          id: customVoiceId(service.id, voice.name),
          name: voice.label ?? voice.name,
          literalName: true,
          lang: voiceLang(voice),
          ...(gender && { gender }),
        };
      }),
    );
  }

  groupVoices(voices: TTSVoice[]): Omit<TTSVoicesGroup, 'disabled'>[] {
    return this.getServices().map((service) => ({
      id: `${this.id}:${service.id}`,
      name: service.name,
      literalName: true,
      voices: voices.filter((voice) => voice.id.startsWith(`${service.id}:`)),
    }));
  }

  cacheScope(req: SpeechSynthesisRequest): string {
    const service = this.#resolve(req.voice)?.service;
    // Only a non-MP3 format joins the key, so existing MP3 caches stay valid.
    const format = service?.responseFormat;
    return JSON.stringify([
      service?.baseUrl,
      service?.model,
      service?.instructions,
      ...(service?.protocol && service.protocol !== 'auto'
        ? [service.protocol, service.region, service.defaultRate, service.defaultPitch]
        : []),
      ...((!service?.protocol || service.protocol === 'auto') && service?.defaultRate
        ? [{ speed: service.defaultRate }]
        : []),
      ...(format && format !== 'mp3' ? [format] : []),
    ]);
  }

  #pools = new Map<string, PrefetchPool<SpeechSynthesisResult>>();
  #warm = new Map<string, SpeechSynthesisResult>();
  #priorities = new WeakMap<SpeechSynthesisRequest, 'lookahead' | 'next-chapter' | 'current'>();
  prefetch(
    reqs: SpeechSynthesisRequest[],
    lane: TTSLane,
    signal: AbortSignal,
    options?: PrefetchOptions,
  ) {
    if (lane === 'download' || signal.aborted) return;
    for (const [index, req] of reqs.entries()) {
      this.#priorities.set(
        req,
        options?.background ? 'next-chapter' : index ? 'lookahead' : 'current',
      );
      void this.synthesize(req, signal, options)
        .then((result) => {
          if (!signal.aborted) options?.onDelivered?.(req, result);
        })
        .catch(() => {});
    }
  }
  async synthesize(req: SpeechSynthesisRequest, signal: AbortSignal, options?: PrefetchOptions) {
    if (signal.aborted) throw abortError();
    const service = this.#resolve(req.voice)?.service;
    if (!service) throw new SpeechSynthesisPermanentError('Unknown voice: ' + req.voice);
    const limit = Math.min(
      8,
      Math.max(1, Math.floor(service.maxConcurrency ?? (service.localOnly ? 1 : 2))),
    );
    const id = service.id + ':' + limit;
    let pool = this.#pools.get(id);
    if (!pool) {
      pool = new PrefetchPool(limit);
      this.#pools.set(id, pool);
    }
    const scope = this.cacheScope(req);
    const key = JSON.stringify([scope, req.lang, req.voice, req.pitch, req.text]);
    const priority =
      this.#priorities.get(req) ?? (options?.background ? 'next-chapter' : 'current');
    const warm = this.#warm.get(key);
    // The pool can delay or retry a sentence across a service edit. Check
    // before resolving its destination and before handing any result back.
    const result =
      warm ??
      (await pool.request(
        key,
        priority,
        async (s) => {
          if (this.cacheScope(req) !== scope) throw abortError();
          return this.#fetch(req, s);
        },
        signal,
      ));
    if (this.cacheScope(req) !== scope) throw abortError();
    if (this.#priorities.has(req)) {
      this.#warm.set(key, result);
      if (this.#warm.size > 16) this.#warm.delete(this.#warm.keys().next().value!);
    }
    return { ...result, audio: result.audio.slice(0) };
  }

  async #fetch(req: SpeechSynthesisRequest, signal: AbortSignal): Promise<SpeechSynthesisResult> {
    const resolved = this.#resolve(req.voice);
    if (!resolved) throw new SpeechSynthesisPermanentError(`Unknown voice: ${req.voice}`);
    if (signal.aborted) throw abortError();
    const { service, voice } = resolved;
    if (!validEndpoint(speechEndpoint(service), service.localOnly))
      throw new SpeechSynthesisFatalError('Invalid or non-local speech endpoint');
    const azure = service.protocol === 'azure' ? azureRequest(service, req, voice) : null;
    const isMiMo = isMiMoService(service);
    const isFish = isFishService(service);
    const isElevenLabs = isElevenLabsService(service);
    // Follow the caller's signal only while the request is in flight: tauriFetch
    // rejects unhandled when a finished request is aborted.
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const body =
        service.protocol === 'piper'
          ? {
              text: req.text,
              speaker: /^\d+$/.test(voice) ? Number(voice) : voice,
              length_scale: 1 / Math.max(0.5, Math.min(2.5, service.defaultRate ?? 1)),
            }
          : isMiMo
            ? {
                model: service.model,
                messages: [
                  ...(service.instructions
                    ? [{ role: 'user', content: service.instructions }]
                    : []),
                  { role: 'assistant', content: req.text },
                ],
                audio: { format: 'mp3', voice },
              }
            : {
                model: service.model,
                input: req.text,
                ...(service.defaultRate && {
                  speed: Math.max(0.5, Math.min(2.5, service.defaultRate)),
                }),
                voice,
                ...(service.responseFormat !== 'none' && {
                  response_format: service.responseFormat ?? 'mp3',
                }),
                ...(service.instructions ? { instructions: service.instructions } : {}),
              };
      // Fish and ElevenLabs take text in square brackets as a direction for the
      // voice (`[whispers]`) and a word or two in angle brackets as markup
      // (`<break/>`), but in a book it is text to read. Anything else between
      // `<` and `>` is read as it is, as in `x<y, then z>w` and `x<y-z>w`.
      const text = req.text
        .replace(/[[\]]/g, ' ')
        .replace(
          /<\/?(?!\p{L}[-/][\p{L}\p{N}]>)(\p{L}(?:[\p{L}\p{M}\p{N}_.'’/-]|:(?!\/)|&(?!&))*?[!?]*(?:\s+[\p{L}\p{N}][^\s<>]*?)?)\s*\/?>/gu,
          ' $1 ',
        );
      const res = await getAIFetch()(speechEndpoint(service, encodeURIComponent(voice)), {
        method: 'POST',
        ...(service.localOnly && { redirect: 'error' }),
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(service),
          ...azure?.headers,
          // Fish's own route names its model without the `fish-audio/` prefix.
          ...(isFish && { model: service.model.replace(/^fish-audio\//, '') }),
        },
        body:
          azure?.body ??
          JSON.stringify(
            isFish
              ? { text, reference_id: voice, format: 'mp3' }
              : isElevenLabs
                ? { text, model_id: service.model }
                : body,
          ),
        signal: controller.signal,
      });
      if (!res.ok) {
        // Some proxies echo request headers. Drop reflected values before
        // truncation so a key spanning the display limit is not partially logged.
        const body = await res.text().catch(() => '');
        const credentials = [service.apiKey, ...Object.values(service.headers ?? {})];
        const detail = credentials.some((value) => value && body.includes(value))
          ? ''
          : body.slice(0, 300);
        const message = `${service.name}: HTTP ${res.status}${detail ? ` ${detail}` : ''}`;
        if (FATAL_STATUSES.has(res.status)) throw new SpeechSynthesisFatalError(message);
        if (res.status < 500 && !TRANSIENT_STATUSES.has(res.status)) {
          throw new SpeechSynthesisPermanentError(message);
        }
        throw Object.assign(new Error(message), { status: res.status });
      }
      if (isFish) return await decodeFishStream(res, text);
      if (isElevenLabs) return await decodeElevenLabs(res, text);
      const audio = isMiMo ? await decodeMiMoAudio(res) : unwrapNestedWav(await res.arrayBuffer());
      return { audio, boundaries: [] };
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  #resolve(voiceId: string): { service: CustomTTSService; voice: string } | null {
    const sep = voiceId.indexOf(':');
    if (sep < 0) return null;
    const service = this.getServices().find((s) => s.id === voiceId.slice(0, sep));
    return service ? { service, voice: voiceId.slice(sep + 1) } : null;
  }
}
