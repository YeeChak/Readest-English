import type { TranslationFunc } from '@/hooks/useTranslation';

export function dictionaryDisplayName(dict: { name: string; files: { mdx?: string } }) {
  if (!/^Title\s*\(No HTML code allowed\)$/i.test(dict.name.trim())) return dict.name;
  return (
    dict.files.mdx
      ?.replace(/^.*[\\/]/, '')
      .replace(/\.mdx$/i, '')
      .trim() || dict.name
  );
}

/** Short labels only in the reading picker. Keep imported titles and edition numbers intact. */
export function dictionaryPickerName(title: string, _: TranslationFunc): string {
  const name = title.trim().replace(/\s+/g, ' ');
  const advanced =
    /^Oxford Advanced Learner['’]s English[-–]Chinese Dictionary \((\d+)(?:st|nd|rd|th) edition\)$/i.exec(
      name,
    );
  const phrasal =
    /^Oxford Phrasal Verbs Dictionary \(English[-–]Chinese (\d+)(?:st|nd|rd|th) edition\)$/i.exec(
      name,
    );
  const edition = advanced?.[1] ?? phrasal?.[1];
  if (!edition) return title;
  const shortName = advanced ? _('Oxford Advanced (EN–ZH)') : _('Oxford Phrasal Verbs (EN–ZH)');
  return `${shortName} · ${_('Ed. {{edition}}', { edition })}`;
}

/** Compact shortcuts only. The picker still shows the title with its edition. */
export function dictionaryTabName(title: string, _: TranslationFunc): string {
  const name = title.trim();
  if (/^Oxford Advanced Learner['’]s\b/i.test(name)) return _('Oxford Advanced');
  if (/^Oxford Phrasal Verbs\b/i.test(name)) return _('Phrasal Verbs');
  if (/^(Longman\b|朗文当代)/i.test(name)) return _('Longman');
  if (/^etymonline\b/i.test(name)) return _('Etymology');
  if (/^Wikipedia\b/i.test(name)) return _('Wikipedia');
  return name;
}
