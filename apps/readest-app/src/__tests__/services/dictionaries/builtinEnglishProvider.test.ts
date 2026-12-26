// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { builtinEnglishProvider } from '@/services/dictionaries/providers/builtinEnglishProvider';
import zhCN from '../../../../public/locales/zh-CN/translation.json';

vi.mock('@/i18n/i18n', () => ({
  default: { t: (key: string) => zhCN[key as keyof typeof zhCN] ?? key },
}));

it('shows compact localized morphology and dictionary guidance for an unknown word', async () => {
  const container = document.createElement('div');
  const result = await builtinEnglishProvider.lookup('wandering', {
    container,
    signal: new AbortController().signal,
  });
  expect(result).toMatchObject({ ok: true, sourceLabel: '英语 · 离线' });
  expect(container.textContent).toMatch(/可能的原形.*构词.*wander \+ ing.*MDict/);
  expect(container.textContent).not.toMatch(/Possible|Related|Frequency|For a full definition/);
});
