import { builtInTemplates, upgradeBuiltInTemplates } from '@/services/ai/unified/prompts';
import { isPublicEndpoint } from '@/services/ai/unified/publicProfile';
import type { AIConfig } from '@/services/sync/file/entities';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  AIProviderProfile,
  AITaskType,
  AITaskRoute,
  AIPromptTemplate,
} from '@/services/ai/unified/types';

export interface AIUnifiedSettings {
  rememberApiKeysLocally: boolean;
  profiles: AIProviderProfile[];
  routes: Partial<Record<AITaskType, AITaskRoute>>;
  templates: AIPromptTemplate[];
  privacyMode: 'standard' | 'local-only';
  maxConcurrentRequests: number;
  enablePretranslation: boolean;
  pretranslationConcurrency: number;
  dailyTokenBudget?: number;
}
const today = () => new Date().toISOString().slice(0, 10);
const emptyUsage = () => ({
  requests: 0,
  cacheHits: 0,
  dedupHits: 0,
  fallbacks: 0,
  estimatedTokens: 0,
});
type Clocks = Record<keyof AIConfig, Record<string, number>>;
const emptyClocks = (): Clocks => ({ profiles: {}, routes: {}, prompts: {} });
function publicProfile({ apiKey, customHeaders, oauth, ...profile }: AIProviderProfile) {
  return profile;
}
function localMetadata(p: AIProviderProfile) {
  const profile = publicProfile(p);
  if (!p.oauth) return profile;
  const { accessToken, refreshToken, ...oauth } = p.oauth;
  return { ...profile, oauth };
}
interface State extends AIUnifiedSettings {
  clocks: Clocks;
  upsertProfile: (p: AIProviderProfile) => void;
  deleteProfile: (id: string) => void;
  setTaskRoute: (task: AITaskType, route?: AITaskRoute) => void;
  upsertTemplate: (t: AIPromptTemplate) => void;
  deleteTemplate: (id: string) => void;
  exportConfigSnapshot: (includeSecrets?: boolean) => AIConfig;
  importConfigSnapshot: (data: AIConfig, includeSecrets?: boolean) => void;
  resetUsage: () => void;
  usage: ReturnType<typeof emptyUsage>;
  usageDay: string;
  configure: (settings: Partial<AIUnifiedSettings>) => void;
  record: (metric: keyof State['usage'], amount?: number) => void;
}

export const useAIUnifiedStore = create<State>()(
  persist(
    (set, get) => ({
      profiles: [],
      routes: {},
      templates: builtInTemplates,
      rememberApiKeysLocally: true,
      clocks: emptyClocks(),
      resetUsage: () => set({ usage: emptyUsage(), usageDay: today() }),
      upsertProfile: (p) =>
        set((s) => ({
          profiles: [...s.profiles.filter((x) => x.id !== p.id), { ...p, updatedAt: Date.now() }],
        })),
      deleteProfile: (id) => {
        const s = get();
        for (const [task, r] of Object.entries(s.routes)) {
          if (r.primaryProfileId === id) s.setTaskRoute(task as AITaskType);
          else if (r.fallbackChain.some((f) => f.profileId === id))
            s.setTaskRoute(task as AITaskType, {
              ...r,
              fallbackChain: r.fallbackChain.filter((f) => f.profileId !== id),
            });
        }
        set({
          profiles: s.profiles.filter((p) => p.id !== id),
          clocks: { ...get().clocks, profiles: { ...s.clocks.profiles, [id]: Date.now() } },
        });
      },
      setTaskRoute: (task, route) =>
        set((s) => {
          const routes = { ...s.routes };
          if (route) routes[task] = { ...route, promptTemplateId: route.promptTemplateId ?? task };
          else delete routes[task];
          return {
            routes,
            clocks: { ...s.clocks, routes: { ...s.clocks.routes, [task]: Date.now() } },
          };
        }),
      upsertTemplate: (t) =>
        set((s) => ({
          templates: [...s.templates.filter((x) => x.id !== t.id), t],
          clocks: { ...s.clocks, prompts: { ...s.clocks.prompts, [t.id]: Date.now() } },
        })),
      deleteTemplate: (id) =>
        set((s) => ({
          templates: s.templates.filter((t) => t.id !== id),
          clocks: { ...s.clocks, prompts: { ...s.clocks.prompts, [id]: Date.now() } },
        })),
      exportConfigSnapshot: (includeSecrets = true) => {
        const s = get();
        const withSecrets = includeSecrets && s.rememberApiKeysLocally;
        const deleted = (kind: keyof AIConfig) =>
          Object.fromEntries(
            Object.entries(s.clocks[kind])
              .filter(([id]) => kind !== 'profiles' || !s.profiles.some((p) => p.id === id))
              .map(([id, deletedAt]) => [id, { updatedAt: deletedAt, deletedAt }]),
          );
        return {
          profiles: {
            ...deleted('profiles'),
            ...Object.fromEntries(
              s.profiles
                .filter((p) => withSecrets || isPublicEndpoint(p.baseUrl))
                .map((p) => [p.id, withSecrets ? { ...p } : publicProfile(p)]),
            ),
          },
          prompts: {
            ...deleted('prompts'),
            ...Object.fromEntries(
              s.templates.map((t) => [t.id, { ...t, updatedAt: s.clocks.prompts[t.id] ?? 0 }]),
            ),
          },
          routes: {
            ...deleted('routes'),
            ...Object.fromEntries(
              Object.entries(s.routes).map(([task, r]) => [
                task,
                { ...r, updatedAt: s.clocks.routes[task] ?? 0 },
              ]),
            ),
          },
        };
      },
      importConfigSnapshot: (data, includeSecrets = true) =>
        set((s) => {
          const withSecrets = includeSecrets && s.rememberApiKeysLocally;
          const privateProfiles = withSecrets
            ? []
            : s.profiles.filter((p) => !isPublicEndpoint(p.baseUrl));
          const clocks = emptyClocks();
          for (const kind of ['profiles', 'prompts', 'routes'] as const)
            for (const [id, row] of Object.entries(data[kind]))
              clocks[kind][id] = row.deletedAt ?? row.updatedAt;
          const profiles: AIProviderProfile[] = Object.values(data.profiles)
            .filter(
              (p) =>
                p.deletedAt == null &&
                !privateProfiles.some((local) => local.id === p['id']) &&
                (withSecrets || isPublicEndpoint(p['baseUrl'])),
            )
            .map((row) => {
              const p = row as unknown as AIProviderProfile;
              const local = s.profiles.find(
                (x) => x.id === p.id && x.baseUrl === p.baseUrl && x.kind === p.kind,
              );
              return {
                ...p,
                apiKey: (withSecrets ? p.apiKey : undefined) ?? local?.apiKey ?? '',
                oauth: withSecrets && 'apiKey' in p ? p.oauth : local?.oauth,
                customHeaders:
                  withSecrets && 'apiKey' in p ? p.customHeaders : local?.customHeaders,
              };
            });
          profiles.push(...privateProfiles);
          const templates = Object.values(data.prompts)
            .filter((t) => t.deletedAt == null)
            .map(({ updatedAt, ...t }) => t as unknown as AIPromptTemplate);
          const routes = Object.fromEntries(
            Object.entries(data.routes)
              .filter(([, r]) => r.deletedAt == null)
              .map(([task, { updatedAt, ...r }]) => [task, r]),
          ) as State['routes'];
          return {
            clocks,
            profiles,
            templates: templates.length ? templates : builtInTemplates,
            routes,
          };
        }),
      privacyMode: 'standard',
      maxConcurrentRequests: 4,
      enablePretranslation: false,
      pretranslationConcurrency: 1,
      usage: emptyUsage(),
      usageDay: today(),
      configure: (settings) => set(settings),
      record: (metric, amount = 1) =>
        set((state) => {
          const usage = state.usageDay === today() ? { ...state.usage } : emptyUsage();
          usage[metric] += amount;
          return { usage, usageDay: today() };
        }),
    }),
    {
      name: 'readest-ai-unified-settings',

      merge: (saved, current) => {
        const s = { ...current, ...(saved as Partial<State>) };
        return {
          ...s,
          ...(s.usageDay === today() ? {} : { usage: emptyUsage(), usageDay: today() }),
          templates: upgradeBuiltInTemplates(s.templates),
          profiles: s.profiles.map((p) => ({ ...p, apiKey: p.apiKey ?? '' })),
        };
      },
      partialize: ({
        profiles,
        rememberApiKeysLocally,
        routes,
        templates,
        clocks,
        privacyMode,
        maxConcurrentRequests,
        enablePretranslation,
        pretranslationConcurrency,
        dailyTokenBudget,
        usageDay,
        usage,
      }) => ({
        profiles: rememberApiKeysLocally
          ? profiles
          : profiles.filter((p) => isPublicEndpoint(p.baseUrl)).map(localMetadata),
        rememberApiKeysLocally,
        routes,
        templates,
        clocks,
        privacyMode,
        maxConcurrentRequests,
        enablePretranslation,
        pretranslationConcurrency,
        dailyTokenBudget,
        usageDay,
        usage,
      }),
    },
  ),
);
