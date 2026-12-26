import { useAIUnifiedStore, type AIUnifiedSettings } from '@/store/aiUnifiedStore';
import { cacheKey, UnifiedCache } from './cache';
import { RequestPool, backoff, retryable } from './requestPool';
import { renderPrompt } from './prompts';
import {
  completeProvider,
  streamProviderEvents,
  type ProviderEvent,
  isLocalProvider,
  ProviderError,
} from './providers';
import { sentenceSchema, wordSchema, jsonBody } from './structured';
import type { AIRequest, AIResult, AIStreamChunk, AITaskRoute, AITaskType } from './types';

function routeCandidates(route: AITaskRoute) {
  return [{ profileId: route.primaryProfileId, model: route.primaryModel }, ...route.fallbackChain];
}

export function resolveTaskProfile(config: AIUnifiedSettings, task: AITaskType) {
  const route = config.routes[task];
  if (!route) return;
  for (const { profileId, model } of routeCandidates(route)) {
    const profile = config.profiles.find((p) => p.id === profileId && p.enabled);
    if (profile && (config.privacyMode !== 'local-only' || isLocalProvider(profile))) {
      return { profile, model: model || profile.defaultModel };
    }
  }
  return undefined;
}

const state = useAIUnifiedStore.getState;
const estimate = (s: string) => Math.ceil(s.length / 4);
class PolicyError extends Error {}
export class AIRouter {
  private reservedTokens = 0;
  constructor(
    readonly cache = new UnifiedCache(),
    readonly pool = new RequestPool<ProviderEvent>(),
    readonly retries = 2,
  ) {}
  async complete(request: AIRequest): Promise<AIResult> {
    for await (const item of this.run(
      request,
      request.stream ?? state().routes[request.task]?.stream ?? false,
    )) {
      if (item.done) {
        const { result, model, providerId, cached, usedFallback, latencyMs } = item;
        return { result, model, providerId, cached, usedFallback, latencyMs };
      }
    }
    throw new Error('Missing AI result');
  }
  stream(request: AIRequest) {
    return this.run(request, true);
  }
  private async *run(request: AIRequest, stream: boolean): AsyncGenerator<AIStreamChunk> {
    const start = Date.now();
    const { task, signal } = request;
    signal?.throwIfAborted();
    const config = state();
    const route = config.routes[task];
    if (!route) throw new PolicyError('No route configured for ' + task);
    const prompt = renderPrompt(
      request,
      config.templates.find((t) => t.id === route.promptTemplateId && t.task === task),
    );
    this.pool.maxConcurrent = config.maxConcurrentRequests;
    this.pool.maxPrefetch = config.pretranslationConcurrency;
    // An explicit reanalysis must not return a cached result from a different
    // model. Keep the same enabled-provider and privacy checks below.
    const choice = task === 'grammar_analysis' ? request.analysisChoice : undefined;
    const candidates = choice ? [choice] : routeCandidates(route);
    // A previous answer may be cached under a fallback. Check before retrying the primary.
    const pending = [];
    let last: unknown = new PolicyError('No enabled provider allowed by privacy mode');
    for (const [index, candidate] of candidates.entries()) {
      const profile = config.profiles.find((p) => p.id === candidate.profileId && p.enabled);
      if (!profile) continue;
      const effectiveThinking = (choice ? choice.thinking : route.thinking) ?? profile.thinking;
      const p = {
        ...profile,
        thinking: effectiveThinking,
        temperature: route.temperature ?? profile.temperature,
        maxTokens: route.maxTokens ?? profile.maxTokens,
      };
      const allowed = () => state().privacyMode !== 'local-only' || isLocalProvider(p);
      if (!allowed()) continue;
      const model = candidate.model || p.defaultModel;
      const key = cacheKey(request, prompt, p.id, model, [
        p.kind,
        p.baseUrl,
        p.temperature,
        p.topP,
        p.maxTokens,
        effectiveThinking === 'default' ? undefined : effectiveThinking,
        // Keep free-form dictionary answers out of the structured word cache.
        ...(request.validateDictionaryEntry ? ['dictionary'] : []),
      ]);
      const meta = { providerId: p.id, model, usedFallback: index > 0 };
      const hit = request.bypassCache ? undefined : await this.cache.get(key);
      signal?.throwIfAborted();
      if (hit !== undefined) {
        if (index) config.record('fallbacks');
        config.record('cacheHits');
        yield { done: false, text: hit };
        yield {
          ...meta,
          done: true,
          text: '',
          result: hit,
          cached: true,
          latencyMs: Date.now() - start,
        };
        return;
      }
      pending.push({ p, key, model, meta, allowed });
    }
    for (const { p, key, model, meta, allowed } of pending) {
      if (meta.usedFallback) config.record('fallbacks');
      let result = '';
      try {
        const subscription = this.pool.subscribe(
          key,
          request.priority ?? 'interactive',
          async (emit, shared) => {
            let output = '';
            for (let attempt = 0; ; attempt++) {
              shared.throwIfAborted();
              if (!allowed()) throw new PolicyError('Cloud provider blocked');
              const { usageDay, usage, dailyTokenBudget, record } = state();
              const used =
                usageDay === new Date().toISOString().slice(0, 10) ? usage.estimatedTokens : 0;
              const cost = estimate(prompt.system + prompt.user);
              const remaining =
                dailyTokenBudget === undefined
                  ? Infinity
                  : dailyTokenBudget - used - cost - this.reservedTokens;
              if (remaining < 1) throw new PolicyError('Daily AI token budget exhausted');
              const reserved = Number.isFinite(remaining)
                ? Math.min(p.maxTokens ?? 2048, remaining)
                : 0;
              this.reservedTokens += reserved;
              record('requests');
              record('estimatedTokens', cost);
              let failure: unknown;
              const input = { ...prompt, model, signal: shared };
              try {
                const effective = reserved ? { ...p, maxTokens: reserved } : p;
                if (stream) {
                  for await (const event of streamProviderEvents(effective, input)) {
                    output += event.text ?? '';
                    emit(event);
                  }
                } else output = await completeProvider(effective, input);
                break;
              } catch (error) {
                failure = error;
                if (output || attempt >= this.retries || !retryable(error)) throw error;
              } finally {
                this.reservedTokens -= reserved;
                if (output) record('estimatedTokens', estimate(output));
              }
              await backoff(attempt, failure, shared);
            }
            if (task === 'lookup' && request.validateDictionaryEntry) {
              request.validateDictionaryEntry(output);
            } else if (task === 'grammar_analysis' || task === 'lookup') {
              const schema = task === 'lookup' ? wordSchema : sentenceSchema;
              schema.parse(JSON.parse(jsonBody(output)));
            }
            if (!stream) emit({ text: output });
            await this.cache.set(key, output);
          },
          signal,
          () => config.record('dedupHits'),
        );
        for await (const { text = '', reasoning } of subscription) {
          result += text;
          yield { done: false, text, reasoning };
        }
        yield {
          ...meta,
          result,
          cached: false,
          latencyMs: Date.now() - start,
          done: true,
          text: '',
        };
        return;
      } catch (error) {
        signal?.throwIfAborted();
        // Never append a second model's answer to a partial stream.
        if (
          result ||
          error instanceof PolicyError ||
          (error instanceof Error && error.name === 'AbortError') ||
          (error instanceof ProviderError && [400, 401, 403].includes(error.status))
        )
          throw error;
        last = error;
      }
    }
    throw last;
  }
}
export const defaultRouter = new AIRouter();
