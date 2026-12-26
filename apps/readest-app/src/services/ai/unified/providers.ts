import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import type { AIProviderProfile as Profile, AIThinkingLevel } from './types';

import { ensureValidChatGPTToken, OPENAI_API_RESOURCE } from './chatgptOAuth';
import { AIRequestError, ProviderError, ChatGPTUsageLimitError } from './providerError';
export { ProviderError };
export const openAIResponsesModels = [
  'gpt-5-mini',
  'gpt-5',
  'gpt-5.4-mini',
  'gpt-5.4',
  'gpt-4.1-mini',
  'gpt-4o-mini',
];
export interface ProviderInput {
  system: string;
  user: string;
  model?: string;
  signal?: AbortSignal;
  /** The router reserves this many output tokens across all compatibility retries. */
  outputBudget?: number;
  checkRoute?: () => void;
  usage?: { outputTokens?: number; characters: number };
}
const defaults = {
  'openai-responses': OPENAI_API_RESOURCE,
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  ollama: 'http://localhost:11434',
};
function endpoint(p: Profile, path: string) {
  const url = new URL(p.baseUrl || defaults[p.kind]);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid provider protocol');
  const base = url.pathname.replace(/\/+$/, '');
  const prefix = path.split('/')[1] ?? '';
  url.pathname = base.endsWith(path)
    ? base
    : base + (base.endsWith('/' + prefix) ? path.slice(prefix.length + 1) : path);
  return url;
}
export function isLocalProvider(p: Profile) {
  if (p.oauth?.provider === 'openai-chatgpt') return false;
  if (p.kind !== 'ollama' && !p.localOnly) return false;
  const host = endpoint(p, '/').hostname;
  return /^(localhost|\[::1\]|(?:127|10)\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(
    host,
  );
}
const budgets = { minimal: 512, low: 1024, medium: 4096, high: 8192 };
const anthropicBudgets = { minimal: 1024, low: 2048, medium: 4096, high: 8192 };
type ExplicitThinking = Exclude<AIThinkingLevel, 'default'>;

function openAIThinking(host: string, level: ExplicitThinking) {
  const effort = level === 'off' ? 'none' : level;
  const thinking = { type: level === 'off' ? 'disabled' : 'enabled' };
  if (/(^|\.)openrouter\.ai$/.test(host)) return { reasoning: { effort } };
  if (/(^|\.)deepseek\.com$/.test(host)) return { thinking };
  if (/(^|\.)(siliconflow\.(cn|com)|dashscope\.aliyuncs\.com)$/.test(host))
    return level === 'off'
      ? { enable_thinking: false }
      : { enable_thinking: true, thinking_budget: budgets[level] };
  if (/(^|\.)volces\.com$/.test(host))
    return level === 'off' ? { thinking } : { thinking, reasoning_effort: level };
  return { reasoning_effort: effort };
}
function geminiThinking(model: string, level: ExplicitThinking) {
  if (level === 'off') return { thinkingBudget: 0 };
  const isGemini3 = /(?:^|\/)gemini-3/i.test(model);
  return isGemini3
    ? { thinkingLevel: level.toUpperCase(), includeThoughts: true }
    : { thinkingBudget: budgets[level], includeThoughts: true };
}
function isOpenAIReasoningModel(model: string) {
  return /^(?:o[1-9](?:$|[-.])|gpt-5|gpt-6)/i.test(model) || /codex/i.test(model);
}

const unsupportedBudget =
  'This provider cannot enforce the daily token budget. Choose another provider.';

export function budgetedOutputLimit(p: Profile, model: string, remaining: number) {
  if (p.oauth?.provider === 'openai-chatgpt') throw new AIRequestError(unsupportedBudget);
  const level = p.thinking;
  let reasoning = 0;
  if (level && level !== 'off' && level !== 'default') {
    if (p.kind === 'anthropic') reasoning = anthropicBudgets[level];
    if (p.kind === 'gemini') reasoning = geminiThinking(model, level).thinkingBudget ?? 0;
    if (p.kind === 'openai-compatible') {
      const fields = openAIThinking(endpoint(p, '/').hostname, level);
      if ('thinking_budget' in fields) reasoning = fields.thinking_budget ?? 0;
    }
  }
  const limit = Math.min(p.maxTokens ?? reasoning + 2048, Math.floor(remaining));
  if (limit <= reasoning)
    throw new AIRequestError('Lower the thinking depth or increase the daily token budget.');
  return limit;
}

function build(
  p: Profile,
  input: ProviderInput,
  stream: boolean,
  omitSummary = false,
): { url: URL; body: object } {
  const { system, user, model = p.defaultModel } = input;
  const level = p.thinking === 'default' ? undefined : p.thinking;
  const { temperature, topP: top_p, maxTokens: max_tokens } = p;
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  switch (p.kind) {
    case 'openai-responses': {
      const path = new URL(p.baseUrl || defaults[p.kind]).pathname.replace(/\/+$/, '');
      const url = endpoint(p, path ? '/responses' : '/v1/responses');
      const active = level && level !== 'off';
      const isChatGPTOAuth = p.oauth?.provider === 'openai-chatgpt';
      let reasoning;
      if (active) {
        reasoning = { effort: level, summary: isChatGPTOAuth || omitSummary ? undefined : 'auto' };
      } else if (level === 'off') {
        if (/^gpt-5\.[1-9]|^gpt-6/i.test(model)) reasoning = { effort: 'none' };
        else if (/^gpt-5(?:$|-)/i.test(model)) reasoning = { effort: 'minimal' };
      }
      return {
        url,
        body: {
          model,
          instructions: system.trim() || 'You are a helpful assistant.',
          input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: user }] }],
          stream,
          store: false,
          ...(active || isChatGPTOAuth || isOpenAIReasoningModel(model)
            ? {}
            : { temperature, top_p }),
          max_output_tokens: isChatGPTOAuth ? undefined : max_tokens,
          reasoning,
        },
      };
    }
    case 'anthropic': {
      const budget = level && level !== 'off' ? anthropicBudgets[level] : undefined;
      return {
        url: endpoint(p, '/v1/messages'),
        body: {
          system,
          messages: messages.slice(1),
          model,
          ...(budget
            ? {
                thinking: { type: 'enabled', budget_tokens: budget },
                max_tokens: input.outputBudget ?? Math.max(max_tokens ?? 2048, budget + 2048),
              }
            : {
                temperature,
                top_p,
                max_tokens: max_tokens ?? 2048,
                thinking: level === 'off' ? { type: 'disabled' } : undefined,
              }),
          stream,
        },
      };
    }
    case 'gemini': {
      const url = endpoint(
        p,
        '/v1beta/models/' +
          encodeURIComponent(model.replace(/^models\//, '')) +
          (stream ? ':streamGenerateContent' : ':generateContent'),
      );
      if (stream) url.searchParams.set('alt', 'sse');
      return {
        url,
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature,
            topP: top_p,
            maxOutputTokens: max_tokens,
            thinkingConfig: level && geminiThinking(model, level),
          },
        },
      };
    }
    case 'ollama':
      return {
        url: endpoint(p, '/api/chat'),
        body: {
          messages,
          model,
          stream,
          options: { temperature, top_p, num_predict: max_tokens },
          think: level === 'off' ? false : level === 'minimal' ? 'low' : level,
        },
      };
    default: {
      const url = endpoint(
        p,
        new URL(p.baseUrl || defaults[p.kind]).pathname.replace(/\/+$/, '')
          ? '/chat/completions'
          : '/v1/chat/completions',
      );
      return {
        url,
        body: {
          messages,
          model,
          stream,
          temperature,
          top_p,
          max_tokens,
          ...(level && openAIThinking(url.hostname, level)),
        },
      };
    }
  }
}
async function errorSnippet(body: ReadableStream<Uint8Array> | null) {
  if (!body || body.locked) return '';
  const reader = body.getReader();
  const bytes = new Uint8Array(2048);
  let size = 0;
  try {
    while (size < bytes.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, bytes.length - size);
      bytes.set(chunk, size);
      size += chunk.length;
    }
    return new TextDecoder().decode(bytes.subarray(0, size));
  } catch {
    return '';
  } finally {
    reader.releaseLock();
  }
}
function rejectsOptionalParams(error: string) {
  // Match generic parameter rejections, but not "unknown model" or "unsupported model".
  return (
    /thinking|reasoning|summary|\bthink\b|effort|budget|temperature|top_p|max_output_tokens|max_tokens|extra_forbidden/i.test(
      error,
    ) ||
    /(?:unknown|unrecognized|unsupported|unexpected)[\s_-]+(?:request[\s_-]+)?(?:param|parameter|field|argument|option|key|value)/i.test(
      error,
    )
  );
}

function extractProviderErrorDetail(snippet: string, p: Profile, token?: string): string {
  let detail: unknown = snippet;
  try {
    const data = JSON.parse(snippet);
    detail =
      data?.error?.message ||
      (typeof data?.error === 'string' ? data.error : '') ||
      data?.message ||
      data?.detail;
  } catch {
    // Some gateways return a plain-text rejection.
  }
  if (typeof detail !== 'string' || detail.trimStart().startsWith('<')) return '';
  let message = detail
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/Bearer\s+\S+|(?:sk-|oaiapp_)[A-Za-z0-9_-]+|eyJ[A-Za-z0-9._-]+/gi, '[redacted]')
    .replace(
      /((?:client[_-]?secret|api[_-]?key|(?:access|refresh)[_-]?token)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
      '$1[redacted]',
    );
  // Proxies can echo opaque credentials without a recognizable prefix.
  for (const secret of [
    token,
    p.oauth?.accessToken,
    p.oauth?.refreshToken,
    p.oauth?.clientId,
    p.apiKey,
    ...Object.values(p.customHeaders ?? {}),
  ]) {
    if (secret) message = message.replaceAll(secret, '[redacted]');
  }
  return message.slice(0, 220);
}

async function send(
  p: Profile,
  signal: AbortSignal,
  request: URL | { input: ProviderInput; stream: boolean },
  retryAuth?: { token: string; refreshed: boolean },
  options: { retriedParams?: boolean; omitSummary?: boolean } = {},
): Promise<{ res: Response; errorDetail: (message: string) => string }> {
  signal.throwIfAborted();
  const input = request instanceof URL ? undefined : request.input;
  input?.checkRoute?.();
  if (useAIUnifiedStore.getState().privacyMode === 'local-only' && !isLocalProvider(p))
    throw new Error('Cloud provider blocked');
  const { url, body } =
    request instanceof URL
      ? { url: request, body: undefined }
      : build(p, request.input, request.stream, options.omitSummary);
  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (p.kind === 'anthropic') {
    headers.set('x-api-key', p.apiKey);
    headers.set('anthropic-version', '2023-06-01');
  } else if (p.kind === 'gemini') headers.set('x-goog-api-key', p.apiKey);
  else if (p.apiKey) headers.set('Authorization', 'Bearer ' + p.apiKey);
  for (const [key, value] of Object.entries(p.customHeaders ?? {})) headers.set(key, value);
  if (p.oauth?.provider === 'openai-chatgpt') {
    if (
      p.kind !== 'openai-responses' ||
      url.origin + url.pathname !== OPENAI_API_RESOURCE + (body ? '/responses' : '/models')
    )
      throw new ProviderError(
        'ChatGPT OAuth requires the official OpenAI Responses endpoint.',
        400,
      );
    if (p.oauth.planUsageGranted === false)
      throw new ProviderError('Plan usage permission was not granted during sign-in.', 403);
    retryAuth ??= { token: await ensureValidChatGPTToken(p, { signal }), refreshed: false };
    headers.set('Authorization', 'Bearer ' + retryAuth.token);
  }
  const transport =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
      ? (await import('../utils/httpFetch')).getAIFetch()
      : fetch;
  // Loading the native fetch bridge or refreshing OAuth may have yielded to
  // changes in Settings. Revalidate at the last point before every POST.
  signal.throwIfAborted();
  input?.checkRoute?.();
  const res = await transport(url.href, {
    method: body ? 'POST' : 'GET',
    headers,
    body: JSON.stringify(body),
    signal,
    redirect: 'error',
  });
  // Stream failures can echo the refreshed credential, which may differ from the saved one.
  const errorDetail = (message: string) => extractProviderErrorDetail(message, p, retryAuth?.token);
  if (!res.ok) {
    if (res.status === 401 && retryAuth && !retryAuth.refreshed && p.oauth?.refreshToken) {
      await res.body?.cancel().catch(() => {});
      input?.checkRoute?.();
      const latest = useAIUnifiedStore.getState().profiles.find((row) => row.id === p.id) ?? p;
      if (latest.oauth?.clientId !== p.oauth.clientId)
        throw new ProviderError('ChatGPT session changed. Please try again.', 401);
      const token = await ensureValidChatGPTToken(latest, {
        forceRefresh: latest.oauth?.accessToken === retryAuth.token || latest === p,
        signal,
      });
      return send(p, signal, request, { token, refreshed: true }, options);
    }
    const raw = res.headers.get('Retry-After') || '0';
    const delay = Math.max(
      0,
      (Number.isFinite(+raw) ? +raw * 1000 : Date.parse(raw) - Date.now()) || 0,
    );
    const snippet = [400, 403, 404, 422, 429].includes(res.status)
      ? await errorSnippet(res.body)
      : '';
    await res.body?.cancel().catch(() => {});
    if (
      input?.outputBudget &&
      (res.status === 400 || res.status === 422) &&
      /max_(?:output_|completion_)?tokens|maxOutputTokens|num_predict/i.test(snippet)
    ) {
      throw new AIRequestError(unsupportedBudget);
    }
    if (body && !options.retriedParams && (res.status === 400 || res.status === 422)) {
      const explicitThinking = p.thinking && p.thinking !== 'default';
      if (
        p.kind === 'openai-responses' &&
        !options.omitSummary &&
        explicitThinking &&
        p.thinking !== 'off' &&
        /summary|verified|organization/i.test(snippet)
      ) {
        return send(p, signal, request, retryAuth, { omitSummary: true, retriedParams: true });
      }
      if (
        (explicitThinking ||
          p.temperature != null ||
          p.topP != null ||
          (!input?.outputBudget && p.maxTokens != null)) &&
        rejectsOptionalParams(snippet)
      ) {
        return send(
          {
            ...p,
            thinking: 'default',
            temperature: undefined,
            topP: undefined,
            maxTokens: input?.outputBudget,
          },
          signal,
          request,
          retryAuth,
          { retriedParams: true },
        );
      }
    }
    if (res.status === 429 && snippet.includes('subscription_sharing_usage_limit_exceeded'))
      throw new ChatGPTUsageLimitError(delay);
    const detail = errorDetail(snippet);
    throw new ProviderError(
      'AI provider HTTP ' + res.status + (detail ? ': ' + detail : ''),
      res.status,
      delay,
    );
  }
  return { res, errorDetail };
}
async function* lines(response: Response, signal: AbortSignal, onBytes: () => void) {
  if (!response.body) throw new ProviderError('Missing response body');
  const reader = response.body.getReader();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder();
  let rest = '';
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (value?.byteLength) onBytes();
      rest += decoder.decode(value, { stream: !done });
      const rows = rest.split(/\r?\n/);
      rest = rows.pop() ?? '';
      yield* rows;
      if (done) {
        if (rest) yield rest;
        return;
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    await cancel();
    reader.releaseLock();
  }
}

export interface ProviderEvent {
  text?: string;
  reasoning?: string;
}
interface ChatMessage {
  content?: string;
  reasoning_content?: string;
  reasoning?: string;
}
interface Payload {
  usage?: { completion_tokens?: number; output_tokens?: number };
  usageMetadata?: { candidatesTokenCount?: number; thoughtsTokenCount?: number };
  eval_count?: number;
  error?: { message?: string } | string;
  status?: string;
  stop_reason?: string;
  done_reason?: string;
  response?: { error?: { message?: string }; status?: string; usage?: { output_tokens?: number } };
  object?: string;
  output_text?: string;
  output?: {
    type: string;
    content?: { type: string; text?: string }[];
    summary?: { text?: string }[];
  }[];
  type?: string;
  delta?: string | { type?: string; text?: string; thinking?: string; stop_reason?: string };
  content?: { type?: string; text?: string; thinking?: string }[];
  message?: string | { content?: string; thinking?: string };
  choices?: { message?: ChatMessage; delta?: ChatMessage; finish_reason?: string }[];
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
}

function extract(data: Payload, errorDetail: (message: string) => string): ProviderEvent {
  if (data.type === 'response.failed' || data.type === 'error') {
    const message =
      data.response?.error?.message ||
      (typeof data.error === 'string' ? data.error : data.error?.message) ||
      (typeof data.message === 'string' ? data.message : undefined);
    throw new ProviderError(errorDetail(message ?? '') || 'Provider returned an error');
  }
  if (data.error) throw new ProviderError('Provider returned an error');
  if (
    data.type === 'response.incomplete' ||
    data.status === 'incomplete' ||
    data.response?.status === 'incomplete' ||
    data.choices?.[0]?.finish_reason === 'length' ||
    data.done_reason === 'length' ||
    data.stop_reason === 'max_tokens' ||
    (typeof data.delta === 'object' && data.delta?.stop_reason === 'max_tokens') ||
    data.candidates?.[0]?.finishReason === 'MAX_TOKENS'
  )
    throw new AIRequestError(
      'The AI response was cut short. Increase the output limit or shorten the text.',
    );
  if (data.type === 'response.output_text.delta')
    return { text: typeof data.delta === 'string' ? data.delta : undefined };
  if (
    data.type === 'response.reasoning_summary_text.delta' ||
    data.type === 'response.reasoning_text.delta'
  )
    return { reasoning: typeof data.delta === 'string' ? data.delta : undefined };
  if (
    data.object === 'response' ||
    typeof data.output_text === 'string' ||
    Array.isArray(data.output)
  ) {
    const output = data.output ?? [];
    return {
      text:
        data.output_text ||
        output
          .filter((item) => item.type === 'message')
          .flatMap((item) => item.content ?? [])
          .filter((part) => part.type === 'output_text')
          .map((part) => part.text)
          .join(''),
      reasoning: output
        .filter((item) => item.type === 'reasoning')
        .flatMap((item) => item.summary ?? [])
        .map((part) => part.text)
        .join(''),
    };
  }
  const choice = data.choices?.[0];
  if (choice) {
    const { delta, message } = choice;
    return {
      text: delta?.content ?? message?.content,
      reasoning:
        delta?.reasoning_content ||
        delta?.reasoning ||
        message?.reasoning_content ||
        message?.reasoning,
    };
  }
  if (data.message && typeof data.message !== 'string')
    return { text: data.message.content, reasoning: data.message.thinking };
  if (data.type === 'content_block_delta' && typeof data.delta !== 'string') {
    return data.delta?.type === 'thinking_delta'
      ? { reasoning: data.delta.thinking }
      : { text: data.delta?.text };
  }
  const parts = data.candidates?.[0]?.content?.parts;
  if (parts)
    return {
      text: parts
        .filter((part) => !part.thought)
        .map((part) => part.text)
        .join(''),
      reasoning: parts
        .filter((part) => part.thought)
        .map((part) => part.text)
        .join(''),
    };
  return {
    text: data.content
      ?.filter((block) => !block.type || block.type === 'text')
      .map((block) => block.text)
      .join(''),
    reasoning: data.content
      ?.filter((block) => block.type === 'thinking')
      .map((block) => block.thinking)
      .join(''),
  };
}

function parseReply(
  raw: string,
  errorDetail: (message: string) => string,
  usage: ProviderInput['usage'],
) {
  const data: Payload = JSON.parse(raw);
  if (!data || typeof data !== 'object') throw new ProviderError('Empty provider response');
  if (usage) {
    // These are cumulative counts, including reasoning even when the service
    // does not return the underlying text. Never persist the reasoning itself.
    const count =
      data.usage?.completion_tokens ??
      data.usage?.output_tokens ??
      data.response?.usage?.output_tokens ??
      data.eval_count ??
      (data.usageMetadata?.candidatesTokenCount ?? 0) +
        (data.usageMetadata?.thoughtsTokenCount ?? 0);
    if (Number.isSafeInteger(count) && count > 0)
      usage.outputTokens = Math.max(usage.outputTokens ?? 0, count);
  }
  const event = extract(data, errorDetail);
  if (usage) usage.characters += (event.text?.length ?? 0) + (event.reasoning?.length ?? 0);
  return event;
}

// Only hold a suffix that could become a tag in the next delta.
function thinkSplitter() {
  let pending = '';
  let thinking = false;
  return function* split(text: string, flush = false): Generator<ProviderEvent> {
    pending += text;
    let start = 0;
    for (const tag of pending.matchAll(/<\/?think>/gi)) {
      const part = pending.slice(start, tag.index);
      if (part) yield thinking ? { reasoning: part } : { text: part };
      thinking = tag[0][1] !== '/';
      start = tag.index + tag[0].length;
    }
    const last = pending.lastIndexOf('<');
    const suffix = pending.slice(last).toLowerCase();
    const hold =
      !flush && last >= start && ('<think>'.startsWith(suffix) || '</think>'.startsWith(suffix));
    const part = pending.slice(start, hold ? last : undefined);
    pending = hold ? pending.slice(last) : '';
    if (part) yield thinking ? { reasoning: part } : { text: part };
  };
}

function streamTimeout(timeoutMs?: number) {
  const controller = new AbortController();
  const abort = () => controller.abort(new DOMException('signal timed out', 'TimeoutError'));
  const hard = setTimeout(abort, Math.max((timeoutMs ?? 120000) * 3, 300000));
  const idleMs = Math.max(timeoutMs ?? 90000, 60000);
  let idle: ReturnType<typeof setTimeout>;
  const reset = () => {
    clearTimeout(idle);
    idle = setTimeout(abort, idleMs);
  };
  reset();
  return {
    signal: controller.signal,
    reset,
    dispose() {
      clearTimeout(idle);
      clearTimeout(hard);
    },
  };
}

async function* generate(
  p: Profile,
  input: ProviderInput,
  stream: boolean,
): AsyncGenerator<ProviderEvent> {
  // Direct plan usage requires streaming HTTP even when the caller wants one complete answer.
  const wireStream = stream || p.oauth?.provider === 'openai-chatgpt';
  const timer = wireStream ? streamTimeout(p.timeoutMs) : undefined;
  const timeout = timer?.signal ?? AbortSignal.timeout(p.timeoutMs ?? 120000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  const split = thinkSplitter();
  try {
    const { res, errorDetail } = await send(p, signal, { input, stream: wireStream });
    const mime = res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (!timer || mime === 'application/json' || mime?.endsWith('+json')) {
      const raw = await res.text();
      if (!raw.trim()) throw new ProviderError('Empty provider response');
      const { text, reasoning } = parseReply(raw, errorDetail, input.usage);
      if (reasoning) yield { reasoning };
      let answered = false;
      for (const event of split(text ?? '', true)) {
        if (event.text) answered = true;
        yield event;
      }
      if (!answered) throw new ProviderError('Empty provider response');
      return;
    }
    let answered = false;
    for await (const line of lines(res, signal, timer.reset)) {
      if (p.kind !== 'ollama' && !line.startsWith('data:')) continue;
      const raw = (p.kind === 'ollama' ? line : line.slice(5)).trim();
      if (!raw) continue;
      if (raw === '[DONE]') break;
      const { text, reasoning } = parseReply(raw, errorDetail, input.usage);
      if (reasoning) yield { reasoning };
      if (!text) continue;
      for (const event of split(text)) {
        if (event.text) answered = true;
        yield event;
      }
    }
    for (const event of split('', true)) {
      if (event.text) answered = true;
      yield event;
    }
    if (!answered) throw new ProviderError('Empty provider stream');
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  } finally {
    timer?.dispose();
  }
}

export function streamProviderEvents(p: Profile, input: ProviderInput) {
  return generate(p, input, true);
}
export async function* streamProvider(p: Profile, input: ProviderInput) {
  for await (const event of streamProviderEvents(p, input)) {
    if (event.text) yield event.text;
  }
}
export async function completeProvider(p: Profile, input: ProviderInput) {
  let result = '';
  for await (const part of generate(p, input, false)) result += part.text ?? '';
  if (!result) throw new ProviderError('Empty provider response');
  return result;
}

function modelsEndpoint(p: Profile) {
  switch (p.kind) {
    case 'ollama':
      return endpoint(p, '/api/tags');
    case 'anthropic':
      return endpoint(p, '/v1/models');
    case 'gemini':
      return endpoint(p, '/v1beta/models');
    case 'openai-responses':
      if (p.oauth?.provider === 'openai-chatgpt') return new URL(OPENAI_API_RESOURCE + '/models');
      break;
  }
  const url = endpoint(p, '/');
  const suffix = p.kind === 'openai-responses' ? /\/responses$/ : /\/chat\/completions$/;
  const base = url.pathname.replace(/\/+$/, '').replace(suffix, '');
  url.pathname = (base || '/v1') + '/models';
  return url;
}

interface ModelCatalog {
  data?: { id?: string }[];
  models?: {
    name?: string;
    id?: string;
    slug?: string;
    visibility?: string;
    supportedGenerationMethods?: string[];
  }[];
}

function modelNames(p: Profile, catalog: ModelCatalog | string[]) {
  const clean = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  if (Array.isArray(catalog)) return p.kind === 'openai-compatible' ? catalog.map(clean) : [];
  const models = Array.isArray(catalog?.models) ? catalog.models : [];
  const ids = Array.isArray(catalog?.data)
    ? catalog.data.map((m) => clean(m?.id)).filter(Boolean)
    : [];
  switch (p.kind) {
    case 'ollama':
      return models.map((m) => clean(m?.name));
    case 'anthropic':
      return ids;
    case 'gemini':
      return models
        .filter(
          (m) =>
            !Array.isArray(m?.supportedGenerationMethods) ||
            m.supportedGenerationMethods.includes('generateContent'),
        )
        .map((m) =>
          clean(m?.name)
            .replace(/^models\//, '')
            .trim(),
        );
    case 'openai-responses':
      if (p.oauth?.provider === 'openai-chatgpt') {
        const visible = models.filter((m) => m?.visibility === 'list');
        const slugs = (visible.length ? visible : models)
          .map((m) => clean(m?.slug))
          .filter(Boolean);
        return slugs.length ? slugs : ids;
      }
      return ids.length ? ids : models.map((m) => clean(m?.slug) || clean(m?.id) || clean(m?.name));
    case 'openai-compatible':
      return ids.length ? ids : models.map((m) => clean(m?.id) || clean(m?.slug) || clean(m?.name));
  }
}

export async function listProviderModels(p: Profile, signal?: AbortSignal): Promise<string[]> {
  const timeout = AbortSignal.timeout(Math.min(p.timeoutMs ?? 12000, 15000));
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const { res } = await send(p, combined, modelsEndpoint(p));
  let catalog: ModelCatalog | string[];
  try {
    catalog = await res.json();
  } catch {
    combined.throwIfAborted();
    throw new ProviderError('Invalid JSON in provider model list');
  }
  return [...new Set(modelNames(p, catalog).filter(Boolean))];
}

export const listOllamaModels = listProviderModels;

interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  error?: string;
  models?: string[];
  modelsFromFallback?: boolean;
}

export async function testConnection(
  p: Profile,
  signal?: AbortSignal,
): Promise<ConnectionTestResult> {
  const start = Date.now();
  let models: string[] | undefined;
  try {
    const configured = p.defaultModel.trim();
    const savedOAuth = () =>
      useAIUnifiedStore.getState().profiles.find((row) => row.id === p.id)?.oauth;
    const before = p.oauth && savedOAuth();
    try {
      models = await listProviderModels(p, signal);
    } catch (error) {
      // Some relays support generation but disable the catalog endpoint.
      signal?.throwIfAborted();
      if (p.kind === 'ollama' || !configured) throw error;
    }
    if (p.kind !== 'ollama') {
      const model = configured || models?.[0];
      if (!model) throw new ProviderError('No models returned by this provider');
      // The catalog request may have rotated the saved OAuth credentials.
      const latest = before && savedOAuth();
      const oauth =
        latest && latest !== before && latest.clientId === p.oauth?.clientId ? latest : p.oauth;
      await completeProvider(
        {
          ...p,
          oauth,
          maxTokens:
            oauth?.provider === 'openai-chatgpt'
              ? undefined
              : p.kind === 'openai-responses'
                ? 512
                : 16,
        },
        { system: 'Reply briefly.', user: 'Say OK', model, signal },
      );
      if (!models && p.kind === 'openai-responses') {
        return {
          ok: true,
          latencyMs: Date.now() - start,
          models: [...new Set([model, ...(p.availableModels ?? []), ...openAIResponsesModels])],
          modelsFromFallback: true,
        };
      }
    }
    return { ok: true, latencyMs: Date.now() - start, models };
  } catch (error) {
    return { ok: false, latencyMs: Date.now() - start, error: String(error), models };
  }
}
