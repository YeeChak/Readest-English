import React, { useEffect, useRef, useState } from 'react';
import { PiSpinner } from 'react-icons/pi';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useCustomTTSStore } from '@/store/customTTSStore';
import {
  isElevenLabsService,
  isFishService,
  isMiMoService,
  OpenAICompatibleSpeechProvider,
  speechEndpoint,
  validEndpoint,
} from '@/services/tts/providers/openaiCompatible';
import type { CustomTTSService } from '@/types/customTTS';
import {
  BoxedList,
  SettingLabel,
  SettingsRow,
  SettingsSelect,
  SettingsSwitchRow,
} from './primitives';
import SubPageHeader from './SubPageHeader';

const BASE_URL_PRESETS = [
  'https://api.openai.com/v1',
  'https://api.siliconflow.cn/v1',
  'http://127.0.0.1:8880/v1',
];

const MODEL_PRESETS = ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd', 'kokoro'];

type Draft = Omit<CustomTTSService, 'id' | 'addedAt' | 'updatedAt'>;

const presets: Draft[] = [
  {
    name: 'OpenAI TTS',
    protocol: 'openai',
    baseUrl: BASE_URL_PRESETS[0]!,
    model: 'gpt-4o-mini-tts',
  },
  { name: 'Azure Neural TTS', protocol: 'azure', baseUrl: '', region: 'eastus', model: 'neural' },
  {
    name: 'ElevenLabs',
    protocol: 'elevenlabs',
    baseUrl: 'https://api.elevenlabs.io',
    model: 'eleven_multilingual_v2',
  },
  { name: 'Fish Audio', protocol: 'fish', baseUrl: 'https://api.fish.audio', model: 's2-pro' },
  {
    name: 'Kokoro Local',
    protocol: 'kokoro',
    baseUrl: BASE_URL_PRESETS[2]!,
    model: 'kokoro',
    localOnly: true,
    maxConcurrency: 1,
  },
  {
    name: 'Piper Local HTTP',
    protocol: 'piper',
    baseUrl: 'http://127.0.0.1:5000',
    model: 'piper',
    responseFormat: 'wav',
    localOnly: true,
    maxConcurrency: 1,
  },
  { name: 'Custom OpenAI-Compatible', protocol: 'openai', baseUrl: '', model: '' },
];
function parseHeaders(raw: string): Record<string, string> | null {
  try {
    const data = JSON.parse(raw || '{}');
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      Object.entries(data).some(
        ([k, v]) => !/^[-\w]+$/.test(k) || typeof v !== 'string' || /[\r\n]/.test(v),
      )
    )
      return null;
    return data;
  } catch {
    return null;
  }
}
const Field: React.FC<{ id: string; label: string; children: React.ReactNode }> = ({
  id,
  label,
  children,
}) => (
  <div className='flex flex-col gap-2 py-3 pe-4'>
    <SettingLabel as='label' htmlFor={id}>
      {label}
    </SettingLabel>
    {children}
  </div>
);

interface CustomTTSServiceEditorProps {
  service?: CustomTTSService;
  onBack: () => void;
}

const CustomTTSServiceEditor: React.FC<CustomTTSServiceEditorProps> = ({ service, onBack }) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const [draft, setDraft] = useState<Draft>(
    service ?? { name: '', baseUrl: BASE_URL_PRESETS[0]!, model: MODEL_PRESETS[0]! },
  );
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState('');
  const [voiceCount, setVoiceCount] = useState<number | null>(null);

  const [raw, setRaw] = useState(service?.headers ? JSON.stringify(service.headers, null, 2) : '');
  const headers = parseHeaders(raw);
  const preview = useRef<AbortController | null>(null);
  useEffect(() => {
    setTesting(false);
    setVoiceCount(null);
    setError('');
    return () => preview.current?.abort();
  }, [draft, raw]);
  const azure = draft.protocol === 'azure';
  const canSave =
    !!headers &&
    !!draft.name.trim() &&
    !!draft.model.trim() &&
    validEndpoint(
      draft.baseUrl.trim() ||
        (azure ? speechEndpoint({ ...draft, id: '', addedAt: 0, updatedAt: 0 }) : ''),
      draft.localOnly,
    );

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
  };

  const cleaned = (): Draft => ({
    ...draft,
    headers: raw ? (headers ?? undefined) : undefined,
    name: draft.name.trim(),
    baseUrl: draft.baseUrl.trim(),
    model: draft.model.trim(),
    instructions: draft.instructions?.trim() || undefined,
    // A cleared list stays '' rather than undefined, so it syncs.
    voices: draft.voices?.trim(),
  });

  // Lists the service's voices and speaks a short sample with the first one,
  // straight from this device.
  const handleTest = async () => {
    preview.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    preview.current = controller;
    setTesting(true);
    setError('');
    setVoiceCount(null);
    const test: CustomTTSService = { ...cleaned(), id: 'test', addedAt: 0, updatedAt: 0 };
    try {
      const provider = new OpenAICompatibleSpeechProvider(() => [test]);
      const voices = await provider.getAllVoices(signal);
      signal.throwIfAborted();
      const { audio } = await provider.synthesize(
        {
          lang: 'en',
          text: _('Hello! This is how this voice sounds.'),
          voice: voices[0]!.id,
          pitch: 1,
        },
        signal,
      );
      signal.throwIfAborted();
      setVoiceCount(voices.length);
      const isWav = new TextDecoder().decode(audio.slice(0, 4)) === 'RIFF';
      const url = URL.createObjectURL(
        new Blob([audio], {
          type: isWav ? 'audio/wav' : test.responseFormat === 'opus' ? 'audio/ogg' : 'audio/mpeg',
        }),
      );
      signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
      const player = new Audio(url);
      signal.addEventListener('abort', () => player.pause(), { once: true });
      player.onended = player.onerror = () => controller.abort();
      await player.play();
    } catch (err) {
      if (signal.aborted) return;
      controller.abort();
      // The URL it tried, so a wrong base URL is easy to spot.
      const message = err instanceof Error ? err.message : String(err);
      setError(`${message}\n${speechEndpoint(test)}`);
    } finally {
      if (preview.current === controller) setTesting(false);
    }
  };

  const handleSave = () => {
    const store = useCustomTTSStore.getState();
    if (service) store.updateService(service.id, cleaned());
    else store.addService(cleaned());
    void store.saveCustomTTSServices(envConfig);
    onBack();
  };

  const handleDelete = () => {
    if (!service) return;
    const store = useCustomTTSStore.getState();
    store.removeService(service.id);
    void store.saveCustomTTSServices(envConfig);
    onBack();
  };

  const inputClass = 'input input-sm eink-bordered w-full';

  return (
    <div className='my-4 w-full space-y-6'>
      <SubPageHeader
        parentLabel={_('Custom TTS Services')}
        currentLabel={service ? service.name : _('Add TTS Service')}
        description={_('Requests go directly from this device to the service.')}
        onBack={onBack}
      />

      <BoxedList>
        <div className='flex flex-wrap gap-2 py-3'>
          {presets.map((p) => (
            <button
              type='button'
              key={p.name}
              className='btn btn-sm'
              onClick={() => {
                setDraft({
                  apiKey: '',
                  voices: '',
                  instructions: '',
                  region: undefined,
                  localOnly: false,
                  defaultRate: undefined,
                  defaultPitch: undefined,
                  maxConcurrency: undefined,
                  lookaheadSegments: undefined,
                  responseFormat: undefined,
                  ...p,
                });
                setRaw('');
              }}
            >
              {_(p.name)}
            </button>
          ))}
        </div>
        <SettingsRow label={_('Protocol')}>
          <SettingsSelect
            ariaLabel={_('Protocol')}
            value={draft.protocol ?? 'auto'}
            onChange={(e) => update({ protocol: e.target.value as Draft['protocol'] })}
            options={[
              'auto',
              'openai',
              'azure',
              'elevenlabs',
              'fish',
              'mimo',
              'kokoro',
              'piper',
            ].map((value) => ({ value, label: value }))}
          />
        </SettingsRow>
        {azure && (
          <Field id='tts-region' label={_('Azure region or endpoint')}>
            <input
              id='tts-region'
              className={inputClass}
              value={draft.region ?? ''}
              onChange={(e) => update({ region: e.target.value })}
              placeholder='eastus'
            />
          </Field>
        )}
        <Field id='tts-name' label={_('Name')}>
          <input
            id='tts-name'
            type='text'
            className={inputClass}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
            placeholder='OpenAI'
          />
        </Field>
        <Field id='tts-base-url' label={_('Base URL')}>
          <input
            id='tts-base-url'
            type='text'
            dir='ltr'
            className={`${inputClass} rtl:text-right`}
            value={draft.baseUrl}
            onChange={(e) => update({ baseUrl: e.target.value })}
            list='custom-tts-base-urls'
            placeholder={azure ? _('Optional endpoint override') : BASE_URL_PRESETS[0]}
          />
          <datalist id='custom-tts-base-urls'>
            {BASE_URL_PRESETS.map((url) => (
              <option key={url} value={url} />
            ))}
          </datalist>
        </Field>
        <Field id='tts-api-key' label={azure ? 'Ocp-Apim-Subscription-Key' : _('API Key')}>
          <input
            id='tts-api-key'
            type='password'
            className={inputClass}
            value={draft.apiKey ?? ''}
            // A cleared key stays '' rather than undefined: it syncs, so
            // other devices drop it too.
            onChange={(e) => update({ apiKey: e.target.value })}
            placeholder={_('Optional for local servers')}
            autoComplete='off'
          />
        </Field>
        <Field id='tts-model' label={_('Model')}>
          <input
            id='tts-model'
            type='text'
            className={inputClass}
            value={draft.model}
            onChange={(e) => update({ model: e.target.value })}
            list='custom-tts-models'
            placeholder={MODEL_PRESETS[0]}
          />
          <datalist id='custom-tts-models'>
            {MODEL_PRESETS.map((model) => (
              <option key={model} value={model} />
            ))}
          </datalist>
        </Field>
        <Field id='tts-voices' label={_('Voices')}>
          <input
            id='tts-voices'
            type='text'
            className={inputClass}
            value={draft.voices ?? ''}
            onChange={(e) => update({ voices: e.target.value })}
            placeholder={
              azure
                ? 'en-US-AvaMultilingualNeural, en-US-AndrewMultilingualNeural, zh-CN-XiaoxiaoNeural'
                : 'Kore, Puck, Zephyr'
            }
          />
        </Field>
        {!azure &&
          draft.protocol !== 'piper' &&
          !isFishService(draft) &&
          !isElevenLabsService(draft) && (
            <Field id='tts-instructions' label={_('Instructions')}>
              <textarea
                id='tts-instructions'
                className='textarea textarea-sm eink-bordered w-full'
                rows={3}
                value={draft.instructions ?? ''}
                onChange={(e) => update({ instructions: e.target.value })}
                placeholder={_('Optional, for models that accept a speaking style')}
              />
            </Field>
          )}
        {draft.protocol !== 'piper' &&
          !isMiMoService(draft) &&
          !isFishService(draft) &&
          !isElevenLabsService(draft) && (
            <SettingsRow label={_('Format')}>
              <SettingsSelect
                value={draft.responseFormat ?? 'mp3'}
                onChange={(e) =>
                  update({ responseFormat: e.target.value as CustomTTSService['responseFormat'] })
                }
                ariaLabel={_('Format')}
                options={[
                  { value: 'mp3', label: 'MP3' },
                  { value: 'opus', label: 'Opus' },
                  { value: 'wav', label: 'WAV' },
                  { value: 'none', label: _('Default') },
                ]}
              />
            </SettingsRow>
          )}
        <SettingsSwitchRow
          label={_('Local network only')}
          checked={!!draft.localOnly}
          onChange={() => update({ localOnly: !draft.localOnly })}
        />
        <Field id='tts-headers' label={_('Custom HTTP headers (JSON)')}>
          <textarea
            id='tts-headers'
            value={raw}
            className='textarea textarea-sm'
            autoComplete='off'
            spellCheck={false}
            placeholder='{"X-Client": "reader"}'
            onChange={(e) => setRaw(e.target.value)}
          />
          {!headers && (
            <span className='text-error'>{_('Enter a JSON object with string values.')}</span>
          )}
        </Field>
        {(
          [
            ['defaultRate', _('Speed'), 0.5, 2.5, 0.1],
            ['defaultPitch', _('Pitch'), 0.5, 2, 0.1],
            ['maxConcurrency', _('Concurrent requests'), 1, 8, 1],
            ['lookaheadSegments', _('Look-ahead segments'), 0, 8, 1],
          ] as const
        ).map(
          ([key, label, min, max, step]) =>
            (key !== 'defaultPitch' || azure) && (
              <SettingsRow key={key} label={label}>
                <input
                  aria-label={label}
                  className='input input-sm w-24'
                  type='number'
                  min={min}
                  max={max}
                  step={step}
                  placeholder={_('Auto')}
                  value={draft[key] ?? ''}
                  onChange={(e) =>
                    update({
                      [key]: e.target.value
                        ? Math.min(
                            max,
                            Math.max(
                              min,
                              step === 1 ? Math.floor(+e.target.value) : +e.target.value,
                            ),
                          )
                        : undefined,
                    })
                  }
                />
              </SettingsRow>
            ),
        )}
        <SettingsSwitchRow
          label={_('Enabled')}
          checked={!draft.disabled}
          onChange={() => update({ disabled: !draft.disabled || undefined })}
        />
      </BoxedList>

      <div className='flex flex-col gap-3 px-4'>
        {error && <p className='text-error whitespace-pre-line break-words text-sm'>{error}</p>}
        {voiceCount !== null && (
          <p className='text-base-content/70 text-sm'>
            {_('{{count}} voices available', { count: voiceCount })}
          </p>
        )}
        <div className='flex justify-end gap-2'>
          <button
            type='button'
            className='btn btn-ghost btn-sm eink-bordered'
            onClick={handleTest}
            disabled={!canSave || testing}
          >
            {testing ? <PiSpinner className='size-4 animate-spin' /> : _('Test')}
          </button>
          <button
            type='button'
            className='btn btn-contrast btn-sm'
            onClick={handleSave}
            disabled={!canSave}
          >
            {_('Save')}
          </button>
        </div>
      </div>

      {service && (
        <BoxedList>
          <button
            type='button'
            className='text-error w-full py-3 text-start'
            onClick={handleDelete}
          >
            {_('Delete TTS Service')}
          </button>
        </BoxedList>
      )}
    </div>
  );
};

export default CustomTTSServiceEditor;
