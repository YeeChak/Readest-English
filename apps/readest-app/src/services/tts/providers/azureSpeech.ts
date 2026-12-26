import type { CustomTTSService } from '@/types/customTTS';
import type { SpeechSynthesisRequest } from './types';
export const azureVoices = [
  'en-US-AvaMultilingualNeural',
  'en-US-AndrewMultilingualNeural',
  'en-GB-SoniaNeural',
  'en-US-JennyNeural',
  'zh-CN-XiaoxiaoNeural',
].map((name) => ({ name, lang: name.includes('Multilingual') ? undefined : name.slice(0, 5) }));
export function azureEndpoint(service: CustomTTSService, list = false) {
  const region = service.region?.trim() || 'eastus';
  if (!service.baseUrl.trim() && !/^https?:\/\//i.test(region) && !/^[a-z0-9-]+$/i.test(region))
    return '';
  const base =
    service.baseUrl.trim() ||
    (/^https?:\/\//i.test(region) ? region : `https://${region}.tts.speech.microsoft.com`);
  return (
    base.replace(/\/(?:cognitiveservices\/(?:v1|voices\/list)\/?)?$/, '') +
    '/cognitiveservices/' +
    (list ? 'voices/list' : 'v1')
  );
}
const escapeXml = (v: string) =>
  v
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
const percent = (value: number, max: number) =>
  (value > 1 ? '+' : '') + Math.round((Math.max(0.5, Math.min(max, value)) - 1) * 100) + '%';
export function azureRequest(s: CustomTTSService, req: SpeechSynthesisRequest, voice: string) {
  const format =
    s.responseFormat === 'opus'
      ? 'ogg-24khz-16bit-mono-opus'
      : s.responseFormat === 'wav'
        ? 'riff-24khz-16bit-mono-pcm'
        : 'audio-24khz-48kbitrate-mono-mp3';
  return {
    headers: { 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': format },
    body: `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escapeXml(req.lang || voice.slice(0, 5))}"><voice name="${escapeXml(voice)}"><prosody rate="${percent(s.defaultRate ?? 1, 2.5)}" pitch="${percent(s.defaultPitch ?? req.pitch, 2)}">${escapeXml(req.text)}</prosody></voice></speak>`,
  };
}
