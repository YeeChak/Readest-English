import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { builtInTemplates } from './prompts';
import { isLocalProvider } from './providers';
import type { AIProviderProfile, AITaskRoute, AITaskType } from './types';

export interface ReadFrogImportSummary {
  importedCount: number;
  createdCount: number;
  updatedCount: number;
  routedTasks: AITaskType[];
  skipped: string[];
  missingApiKeys: number;
  profiles: AIProviderProfile[];
}

// Empty endpoints must be supplied by the export.
const defaults: Record<string, [string, string, AIProviderProfile['kind']?]> = {
  anthropic: ['https://api.anthropic.com', 'claude-haiku-5-5', 'anthropic'],
  google: ['https://generativelanguage.googleapis.com', 'gemini-3.5-flash-lite', 'gemini'],
  ollama: ['http://127.0.0.1:11434', 'gemma3:4b', 'ollama'],
  openai: ['https://api.openai.com/v1', 'gpt-4o-mini'],
  deepseek: ['https://api.deepseek.com/v1', 'deepseek-chat'],
  xai: ['https://api.x.ai/v1', 'grok-4.3'],
  openrouter: ['https://openrouter.ai/api/v1', 'openai/gpt-4o-mini'],
  siliconflow: ['https://api.siliconflow.cn/v1', 'Qwen/Qwen3-Next-80B-A3B-Instruct'],
  volcengine: ['https://ark.cn-beijing.volces.com/api/v3', 'doubao-seed-1-6-flash-250828'],
  alibaba: ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'qwen3.8-flash'],
  moonshotai: ['https://api.moonshot.ai/v1', 'kimi-k3'],
  minimax: ['https://api.minimax.io/v1', 'MiniMax-M2.7'],
  groq: ['https://api.groq.com/openai/v1', 'openai/gpt-oss-20b'],
  deepinfra: ['https://api.deepinfra.com/v1', 'Qwen/Qwen3.5-9B'],
  mistral: ['https://api.mistral.ai/v1', 'mistral-small-latest'],
  togetherai: ['https://api.together.xyz/v1', 'Qwen/Qwen3.5-9B'],
  fireworks: ['https://api.fireworks.ai/inference/v1', 'accounts/fireworks/models/gpt-oss-120b'],
  cerebras: ['https://api.cerebras.ai/v1', 'gpt-oss-120b'],
  perplexity: ['https://api.perplexity.ai', 'sonar'],
  huggingface: ['https://router.huggingface.co/v1', 'Qwen/Qwen3.5-9B'],
  atlascloud: ['https://api.atlascloud.ai/v1', 'deepseek-ai/deepseek-v4-flash'],
  jalapenocloud: ['https://api.jalapeno-cloud.ai/v1', 'GLM-5.3'],
  ifapi: ['https://cn.ifapi.org/v1', 'claude-haiku-5-5'],
  tensdaq: ['https://tensdaq-api.x-aio.com/v1', 'Qwen3-30B-A3B-Instruct-2507'],
  'openai-compatible': ['', 'gpt-4o-mini'],
  'open-responses': ['', 'gpt-4o-mini', 'openai-responses'],
  azure: ['', 'gpt-4o-mini'],
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
const trim = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

export function resolveModelSpec(spec: unknown) {
  const { isCustomModel, customModel, model } = record(spec);
  const selected = (isCustomModel === true && trim(customModel)) || trim(model) || trim(spec);
  return selected === 'use-custom-model' ? '' : selected;
}

function convertProvider(p: Record<string, unknown>, referenced: boolean) {
  const id = trim(p['id']);
  const provider = trim(p['provider']);
  if (!id || !Object.hasOwn(defaults, provider)) return;
  const [canonical, fallbackModel, kind = 'openai-compatible'] = defaults[provider]!;
  const endpoint =
    (provider === 'open-responses' && trim(p['url'])) || trim(p['baseURL']) || canonical;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return;
  if (provider === 'open-responses') url.pathname = url.pathname.replace(/\/responses\/?$/, '');
  const baseUrl = url.search || url.hash ? url.href : url.href.replace(/\/+$/, '');
  const key = trim(p['apiKey']);
  const apiKey = key === '[REDACTED]' ? '' : key;
  const { model, models, temperature, reasoning, providerOptions } = p;
  const { translate: translateSpec, read: readSpec } = record(models);
  const translate = resolveModelSpec(translateSpec);
  const read = resolveModelSpec(readSpec);
  const availableModels = [...new Set([resolveModelSpec(model), translate, read].filter(Boolean))];
  if (!availableModels.length) availableModels.push(fallbackModel);
  const profile: AIProviderProfile = {
    id: 'rf:' + id,
    name: trim(p['name']) || id,
    kind,
    baseUrl,
    apiKey,
    availableModels,
    defaultModel: availableModels[0]!,
    enabled: p['enabled'] !== false,
    localOnly: true,
    updatedAt: Date.now(),
  };
  profile.localOnly = kind === 'ollama' || isLocalProvider(profile);
  const hasCustomModel = [model, translateSpec, readSpec].some((spec) => {
    const { isCustomModel, customModel } = record(spec);
    return isCustomModel === true && trim(customModel);
  });
  const configuredEndpoint =
    url.hostname !== 'api.example.com' && (!id.endsWith('-default') || baseUrl !== canonical);
  if (!apiKey && !profile.localOnly && !referenced && !configuredEndpoint && !hasCustomModel)
    return;

  const headers = Object.entries(record(p['headers'])).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  if (headers.length) profile.customHeaders = Object.fromEntries(headers);
  if (typeof temperature === 'number' && Number.isFinite(temperature) && temperature >= 0)
    profile.temperature = temperature;
  const options = record(providerOptions);
  for (const value of [
    reasoning,
    options['reasoning_effort'],
    record(options['reasoning'])['effort'],
    options['thinkingLevel'],
    record(options['thinkingConfig'])['thinkingLevel'],
  ]) {
    const level = trim(value).toLowerCase();
    if (level === 'none' || level === 'off' || level === 'disabled') {
      profile.thinking = 'off';
      break;
    }
    if (
      level === 'minimal' ||
      level === 'low' ||
      level === 'medium' ||
      level === 'high' ||
      level === 'default'
    ) {
      profile.thinking = level;
      break;
    }
  }
  if (record(options['chat_template_kwargs'] ?? p['chat_template_kwargs'])['thinking'] === false)
    profile.thinking = 'off';
  return { profile, translate, read };
}

export function parseReadFrogConfig(input: unknown) {
  const data: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  const { providersConfig, selectionToolbar, pageTranslation, translate, chat } = record(
    record(data)['config'] ?? data,
  );
  const providers = Array.isArray(data) ? data : providersConfig;
  if (!Array.isArray(providers)) throw new Error('Invalid Read Frog config');

  const { features, builtInActions } = record(selectionToolbar);
  const { dictionary, sentenceAnalysis } = record(builtInActions);
  const providerId = (feature: unknown) => trim(record(feature)['providerId']);
  const legacy = providerId(translate);
  const page = providerId(pageTranslation) || legacy;
  const featureIds: Record<AITaskType, string> = {
    lookup: providerId(dictionary),
    translate_selection: providerId(record(features)['translate']),
    bilingual_inline: page,
    grammar_analysis: providerId(sentenceAnalysis),
    full_text_translate: page,
    chat_rag: providerId(chat),
  };
  const referenced = new Set([...Object.values(featureIds), legacy]);
  const skipped: string[] = [];
  const imported = new Map<string, NonNullable<ReturnType<typeof convertProvider>>>();
  for (const item of providers) {
    const p = record(item);
    const id = trim(p['id']);
    const converted = convertProvider(p, referenced.has(id));
    if (converted) imported.set(id, converted);
    else skipped.push(trim(p['name']) || id || trim(p['provider']));
  }

  const routes: Partial<
    Record<AITaskType, Pick<AITaskRoute, 'primaryProfileId' | 'primaryModel'>>
  > = {};
  for (const task of Object.keys(featureIds) as AITaskType[]) {
    const match = imported.get(featureIds[task]);
    if (!match) continue;
    const model =
      task === 'lookup' || task === 'grammar_analysis' || task === 'chat_rag'
        ? match.read
        : match.translate;
    routes[task] = {
      primaryProfileId: match.profile.id,
      primaryModel: model && model !== match.profile.defaultModel ? model : undefined,
    };
  }
  return { profiles: Array.from(imported.values(), (item) => item.profile), routes, skipped };
}

export function applyReadFrogConfigImport(input: unknown): ReadFrogImportSummary {
  const { profiles, routes, skipped } = parseReadFrogConfig(input);
  const store = useAIUnifiedStore.getState();
  let updatedCount = 0;
  for (const profile of profiles) {
    const previous = store.profiles.find((p) => p.id === profile.id);
    if (previous) {
      updatedCount++;
      if (
        !profile.apiKey &&
        previous.kind === profile.kind &&
        previous.baseUrl === profile.baseUrl
      ) {
        profile.apiKey = previous.apiKey;
        profile.customHeaders ??= previous.customHeaders;
      }
    }
    store.upsertProfile(profile);
  }

  const enabled = profiles.filter((p) => p.enabled);
  const best = enabled.find((p) => p.apiKey || p.localOnly) ?? enabled[0];
  const routedTasks: AITaskType[] = [];
  for (const { task } of builtInTemplates) {
    const previous = store.routes[task];
    const explicit = routes[task];
    const primaryProfileId = explicit?.primaryProfileId ?? (previous ? undefined : best?.id);
    if (!primaryProfileId) continue;
    store.setTaskRoute(task, {
      ...previous,
      primaryProfileId,
      primaryModel: explicit?.primaryModel,
      fallbackChain: previous?.fallbackChain.filter((f) => f.profileId !== primaryProfileId) ?? [],
    });
    routedTasks.push(task);
  }
  return {
    importedCount: profiles.length,
    createdCount: profiles.length - updatedCount,
    updatedCount,
    routedTasks,
    skipped,
    missingApiKeys: profiles.filter((p) => !p.localOnly && !p.apiKey).length,
    profiles,
  };
}
