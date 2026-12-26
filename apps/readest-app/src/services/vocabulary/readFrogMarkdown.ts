import { Document, isMap, parseDocument } from 'yaml';
import { z } from 'zod';
import { content, studyContent } from './readFrogBridge';
import type { VocabularyEntry } from './types';
const marker = 'read-frog';
const identity = z.tuple([z.uuid(), z.uuid()]);
const properties = [
  'term',
  'kind',
  'tags',
  'context',
  'source',
  'collocations',
  'prompt',
  'suspended',
] as const;

export function noteFilename(term: string) {
  const text = Array.from(
    term
      .replace(/[\\/:*?"<>|#^[\]%\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  const name =
    text
      .slice(0, 55)
      .join('')
      .replace(/^\.+|[. ]+$/g, '') || '笔记';
  return (
    (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) ? '_' : '') + name + '.md'
  );
}

export function parseReadFrogMarkdownNote(raw: string, name = '笔记.md') {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!text.startsWith('---\n')) return undefined;
  const end = (text + '\n').indexOf('\n---\n', 3);
  const header = text.slice(4, end < 0 ? undefined : end);
  if (!/^["']?read-frog["']?[ \t]*:/m.test(header)) return undefined;
  if (end < 0) throw Error('缺少属性结束行 ---');
  const doc = parseDocument(header + '\n', { logLevel: 'silent' });
  if (doc.errors.length || doc.warnings.length || !isMap(doc.contents))
    throw Error('请检查 YAML 属性');
  const values: Map<string, unknown> = doc.toJS({ mapAsMap: true, maxAliasCount: 0 });
  const value = values.get(marker);
  const ids =
    value === 'new'
      ? undefined
      : identity.safeParse(typeof value === 'string' ? value.split('/') : []);
  if (ids && !ids.success) throw Error('read-frog 标识无效');
  const fields = Object.fromEntries(
    properties
      .filter((k) => values.has(k) && values.get(k) !== null)
      .map((k) => [k, values.get(k)]),
  );
  if (typeof fields['tags'] === 'string')
    fields['tags'] = fields['tags'].trim() ? [fields['tags']] : [];
  const data = content.safeParse({
    ...(!ids && { term: name.slice(0, -3), kind: 'note' }),
    ...fields,
    meaning: text.slice(end + 5).replace(/\n$/, ''),
  });
  if (!data.success)
    throw Error('请检查属性或正文长度 · ' + data.error.issues.map((e) => e.path[0]).join('、'));
  return { item: ids?.data[0], base: ids?.data[1], data: data.data, header, raw };
}
// Captured pages and AI answers can contain syntax executed by Obsidian community plugins.
function checkMarkdown(text: string) {
  if (/<%|`\$=|(?:`{3,}|~{3,})[ \t]*(?:dataviewjs|meta-bind-js-view)\b/i.test(text))
    throw Error('检测到插件脚本标记，已暂停写入该笔记');
  return text;
}

export function renderReadFrogMarkdownNote(entry: VocabularyEntry) {
  const data = studyContent(entry);
  const doc = new Document({});
  const head = entry.readFrogHeadIds?.[0];
  doc.set(marker, entry.readFrogItemId && head ? entry.readFrogItemId + '/' + head : 'new');
  for (const key of properties) {
    const value = data[key];
    if (Array.isArray(value) ? value.length : value) doc.set(key, value);
  }
  return checkMarkdown(
    '---\n' +
      doc.toString({ lineWidth: 0, defaultKeyType: 'PLAIN', defaultStringType: 'QUOTE_DOUBLE' }) +
      '---\n' +
      data.meaning +
      '\n',
  );
}
