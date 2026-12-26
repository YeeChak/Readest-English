import { z } from 'zod';
import type { SystemSettings } from '@/types/settings';
import type { EnvConfigType } from '@/services/environment';
import type { FileSyncProvider } from './file/provider';
import { ancestorsOf, buildBasePath } from './file/layout';
import { canonicalJson, type SettingsEnvelope } from './file/entities';

// Use the same allowlist in both directions. API keys, browser sessions, custom
// headers, certificate exceptions and local file paths never enter the envelope.
const endpoint = z.string().refine((value) => {
  try {
    const url = new URL(value);
    return (
      /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash
    );
  } catch {
    return false;
  }
});
const identity = { id: z.string().min(1), name: z.string() };
const dated = { ...identity, addedAt: z.number(), updatedAt: z.number() };
const schemas = {
  customTTSServices: z
    .object({
      ...dated,
      baseUrl: z.union([endpoint, z.literal('')]),
      model: z.string(),
      disabled: z.boolean().optional(),
      protocol: z
        .enum(['auto', 'openai', 'azure', 'elevenlabs', 'fish', 'mimo', 'kokoro', 'piper'])
        .optional(),
      responseFormat: z.enum(['mp3', 'opus', 'wav', 'none']).optional(),
      voices: z.string().optional(),
      instructions: z.string().optional(),
      region: z.union([z.string().regex(/^[a-z0-9-]*$/i), endpoint]).optional(),
      defaultRate: z.number().optional(),
      defaultPitch: z.number().optional(),
      maxConcurrency: z.number().optional(),
      lookaheadSegments: z.number().optional(),
    })
    .refine((service) => service.protocol === 'azure' || !!service.baseUrl),
  customTranslators: z.object({
    ...dated,
    type: z.enum(['openai-compatible', 'deepl', 'apple-intelligence']),
    baseUrl: endpoint.optional(),
    model: z.string().optional(),
    temperature: z.number().optional(),
    thinking: z.literal('off').optional(),
    disabled: z.boolean().optional(),
  }),
  translationPrompts: z.object({ ...dated, systemPrompt: z.string() }),
  opdsCatalogs: z.object({
    ...identity,
    url: endpoint,
    description: z.string().optional(),
    disabled: z.boolean().optional(),
    addedAt: z.number().optional(),
    sortOrder: z.number().optional(),
  }),
  customTextures: z.object({
    ...identity,
    animated: z.boolean().optional(),
    contentId: z.string().regex(/^[0-9a-f]{32}$/i),
    byteSize: z.number().int().positive(),
    filename: z.string().regex(/^[^\\/:*?"<>|%#\x00-\x1f]+\.(png|jpe?g|webp|gif|avif|bmp)$/i),
  }),
};
type Group = keyof typeof schemas;
type Item = Record<string, unknown> & { id: string };
const categories = {
  customTTSServices: 'custom_tts',
  customTranslators: 'custom_translator',
  translationPrompts: 'custom_translator',
  opdsCatalogs: 'opds_catalog',
  customTextures: 'texture',
} as const;
const groups = Object.keys(schemas) as Group[];
const prefix = (group: Group) => 'custom/' + group + '/';

function encode(group: Group, row: Item) {
  if (row['deletedAt'] || row['localOnly'] || row['unavailable']) return;
  const input =
    group === 'customTextures'
      ? { ...row, filename: String(row['path']).split(/[\\/]/).pop() }
      : row;
  const parsed = schemas[group].safeParse(input);
  return parsed.success ? canonicalJson(parsed.data) : undefined;
}

// One clock per item lets two devices add independent services. A clock
// without a value is the existing settings protocol's deletion marker.
export function appendCustomSettings(
  settings: SystemSettings,
  last: SettingsEnvelope,
  out: SettingsEnvelope,
) {
  for (const group of groups) {
    if (settings.syncCategories?.[categories[group]] === false) continue;
    const seen = new Set<string>();
    for (const row of (settings[group] ?? []) as unknown as Item[]) {
      const key = prefix(group) + row.id;
      // A private or unavailable item is not a removal on other devices.
      if (!row['deletedAt']) seen.add(key);
      const value = encode(group, row);
      if (value === undefined) continue;
      out.values[key] = value;
      out.fieldUpdatedAt[key] =
        last.fieldUpdatedAt[key] === undefined
          ? Number(row['updatedAt'] ?? row['addedAt'] ?? 0)
          : last.values[key] === value
            ? last.fieldUpdatedAt[key]
            : Date.now();
    }
    for (const key of Object.keys(last.fieldUpdatedAt)) {
      if (key.startsWith(prefix(group)) && !seen.has(key))
        out.fieldUpdatedAt[key] =
          last.values[key] === undefined ? last.fieldUpdatedAt[key]! : Date.now();
    }
  }
}

export function mergeCustomSettings(
  settings: SystemSettings,
  before: SettingsEnvelope,
  remote: SettingsEnvelope,
  saved: SettingsEnvelope,
) {
  const patch: Partial<SystemSettings> = {};
  for (const group of groups) {
    if (settings.syncCategories?.[categories[group]] === false) continue;
    const rows = new Map(
      ((settings[group] ?? []) as unknown as Item[]).map((row) => [row.id, row]),
    );
    let changed = false;
    for (const [key, stamp] of Object.entries(remote.fieldUpdatedAt)) {
      if (!key.startsWith(prefix(group))) continue;
      const id = key.slice(prefix(group).length);
      const local = rows.get(id);
      const value = local && encode(group, local);
      const restoringTexture =
        group === 'customTextures' &&
        local?.['unavailable'] &&
        !local['deletedAt'] &&
        !local['localOnly'] &&
        remote.values[key] !== undefined;
      if ((local && value === undefined && !restoringTexture) || value !== before.values[key]) {
        // A local edit raced the provider. Preserve its previous clock for the next pass.
        if (before.fieldUpdatedAt[key] !== undefined)
          saved.fieldUpdatedAt[key] = before.fieldUpdatedAt[key];
        if (before.values[key] !== undefined) saved.values[key] = before.values[key];
        continue;
      }
      const incoming = remote.values[key];
      if (incoming === undefined) {
        if (rows.delete(id)) changed = true;
      } else {
        if (typeof incoming !== 'string') throw Error('Invalid custom settings');
        const parsed = schemas[group].parse(JSON.parse(incoming));
        if (id !== parsed.id) throw Error('Custom setting ID mismatch');
        saved.values[key] = canonicalJson(parsed);
        if (saved.values[key] !== value) {
          const row: Item = { ...parsed };
          if ('filename' in parsed) {
            row['bundleDir'] = 'sync-' + parsed.contentId;
            row['path'] = row['bundleDir'] + '/' + parsed.filename;
            delete row['filename'];
          } else if (local) {
            // Never forward a device's credentials to a different endpoint.
            const sameEndpoint = ['url', 'baseUrl', 'protocol', 'region', 'type'].every(
              (k) => local[k] === row[k],
            );
            if (sameEndpoint)
              for (const k of [
                'apiKey',
                'headers',
                'username',
                'password',
                'customHeaders',
                'accessToken',
                'allowSelfSignedCert',
                'autoDownload',
                'redownloadUpdated',
                'contentId',
              ])
                if (Object.hasOwn(local, k)) row[k] = local[k];
          }
          rows.set(id, row);
          changed = true;
        }
      }
      saved.fieldUpdatedAt[key] = stamp;
    }
    if (changed) Object.assign(patch, { [group]: Array.from(rows.values()) });
  }
  return patch;
}

// Like fonts, texture bytes live separately from settings. Only locally
// generated content IDs and validated image filenames can form paths.
export async function syncTextureFiles(
  provider: FileSyncProvider,
  env: EnvConfigType,
  settings: SystemSettings,
  data: SettingsEnvelope,
  direction: 'push' | 'pull',
) {
  for (const [key, value] of Object.entries(data.values)) {
    if (!key.startsWith(prefix('customTextures')) || typeof value !== 'string') continue;
    if (settings.syncCategories?.texture === false) return;
    const { id, filename, contentId, byteSize } = schemas.customTextures.parse(JSON.parse(value));
    if (key !== prefix('customTextures') + id) throw Error('Texture ID mismatch');
    const local = settings.customTextures?.find((t) => t.id === id);
    if (direction === 'pull' && local?.contentId === contentId && !local.unavailable) continue;
    if (
      direction === 'push' &&
      (!local || local.contentId !== contentId || local.deletedAt || local.unavailable)
    )
      continue;
    const path = buildBasePath(provider.rootPath) + '/textures/' + contentId + '/' + filename;
    const app = await env.getAppService();
    const head = await provider.head(path);
    if (head && head.size !== undefined && head.size !== byteSize)
      throw Error('Unexpected texture size');
    if (direction === 'push' && local && !head) {
      const bytes = (await app.readFile(local.path, 'Images', 'binary')) as ArrayBuffer;
      if (bytes.byteLength !== byteSize) throw Error('Texture size changed');
      await provider.ensureDir(ancestorsOf(path));
      await provider.writeBinary(path, bytes);
    } else if (direction === 'pull') {
      if (head?.size !== byteSize) throw Error('Missing texture');
      const bytes = await provider.readBinary(path);
      if (bytes?.byteLength !== byteSize) throw Error('Incomplete texture');
      const dir = 'sync-' + contentId;
      await app.createDir(dir, 'Images', true);
      await app.writeFile(dir + '/' + filename, 'Images', bytes);
    }
  }
}
