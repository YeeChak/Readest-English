// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

// Enter the BufferedTTSClient <-> constants import cycle where the app does.
import '@/services/environment';
import { BufferedTTSClient } from '@/services/tts/BufferedTTSClient';
import { TTSUtils } from '@/services/tts/TTSUtils';
import type { SpeechProvider } from '@/services/tts/providers/types';

const provider: SpeechProvider = {
  id: 'availability-test',
  label: 'Availability',
  init: async () => true,
  getAllVoices: async () => [
    { id: 'val-1', name: 'Val', lang: 'en-US', disabled: true },
    { id: 'amy-1', name: 'Amy', lang: 'en-US' },
  ],
  synthesize: async () => ({ audio: new ArrayBuffer(0), boundaries: [] }),
};

describe('BufferedTTSClient with unavailable provider voices', () => {
  it('never picks a disabled voice, even a remembered one', async () => {
    const client = new BufferedTTSClient(provider);
    await client.init();
    expect(await client.getVoiceIdFromLang('en')).toBe('amy-1');
    // Remembered before the voice became unavailable.
    TTSUtils.setPreferredVoice('availability-test', 'en', 'val-1');
    expect(await client.getVoiceIdFromLang('en')).toBe('amy-1');
  });

  it('lists voices in the order the provider gives, when it has one', async () => {
    const client = new BufferedTTSClient({
      ...provider,
      compareVoices: (a, b) => b.name.localeCompare(a.name),
    });
    await client.init();
    expect((await client.getVoices('en'))[0]!.voices.map((v) => v.id)).toEqual(['val-1', 'amy-1']);
  });
});
