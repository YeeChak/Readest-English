// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { englishCoreLexicon, englishIndex, phraseEntries } from '@/data/englishCoreLexicon';
import { lemmatizeEnglish } from '@/services/dictionaries/lemmatize/english';
import { buildLookupCandidates } from '@/services/dictionaries/lookupCandidates';
import { detectPhrases } from '@/services/dictionaries/phraseDetector';
import { builtinEnglishProvider } from '@/services/dictionaries/providers/builtinEnglishProvider';
vi.hoisted(() => {});
import { getEnabledProviders } from '@/services/dictionaries/registry';

it('finds irregular forms', () => {
  for (const pair of 'abode:abide begotten:beget misled:mislead clung:cling besought:beseech smitten:smite born:bear curricula:curriculum bacteria:bacterium media:medium phenomena:phenomenon strata:stratum worse:badly more:many'.split(
    ' ',
  )) {
    const [word, base] = pair.split(':');
    expect(lemmatizeEnglish(word!)).toContain(base);
  }
});
it('offers spelling variants in both directions and prioritizes the original', () => {
  for (const pair of 'colour:color organise:organize centre:center catalogue:catalog travelled:traveled grey:gray defence:defense programme:program judgement:judgment acknowledgement:acknowledgment encyclopaedia:encyclopedia oestrogen:estrogen'.split(
    ' ',
  )) {
    const [a, b] = pair.split(':') as [string, string];
    expect(buildLookupCandidates(a)).toContain(b);
    expect(buildLookupCandidates(b)).toContain(a);
  }
  expect(buildLookupCandidates('colour', 'fr')).not.toContain('color');
  for (const [word, base] of [
    ['well-known', 'known'],
    ['re-examine', 'reexamine'],
    ['happiness', 'happy'],
    ['unhappy', 'happy'],
    ['nonfiction', 'fiction'],
    ['enjoyment', 'enjoy'],
    ['creation', 'create'],
    ['readable', 'read'],
  ] as const) {
    const candidates = buildLookupCandidates(word);
    expect(candidates[0]).toBe(word);
    expect(candidates).toContain(base);
  }
});
it('averages under half a millisecond for a mix of queries', () => {
  const words = [
    'running',
    'well-known',
    'happiness',
    'explanation',
    'cats',
    'grey',
    'encyclopaedia',
  ];
  const start = performance.now();
  for (let i = 0; i < 5000; i++) buildLookupCandidates(words[i % words.length]!, 'en');
  expect((performance.now() - start) / 5000).toBeLessThan(0.5);
});
it('matches every bundled expression and inflected possessives', () => {
  for (const { w } of phraseEntries)
    expect(detectPhrases(w, 0, 1).map((h) => h.canonical)).toContain(w);
  expect(detectPhrases('She broke the ice.', 10, 3)[0]?.canonical).toBe('break the ice');
  expect(detectPhrases('He pulled my leg.', 13, 3)[0]?.canonical).toBe("pull someone's leg");
});
it('uses UTF-16 spans at both ends of a separable verb', () => {
  const sentence = '📚 She picked the dusty old book up.';
  for (const clicked of ['picked', 'up']) {
    const hit = detectPhrases(sentence, sentence.indexOf(clicked), clicked.length)[0]!;
    expect(hit.canonical).toBe('pick up');
    expect(hit.matchedSpans.map((s) => sentence.slice(s.start, s.end))).toEqual(['picked', 'up']);
    expect(sentence.slice(hit.startOffset, hit.endOffset)).toBe('picked the dusty old book up');
  }
  expect(detectPhrases(sentence, sentence.indexOf('book'), 4)).toEqual([]);
  expect(detectPhrases('She picked fruit. Up ahead', 4, 6)).toEqual([]);
  expect(detectPhrases('They called the meeting off', 5, 6)[0]?.canonical).toBe('call off');
  expect(detectPhrases('She picked the very dusty old book up.', 4, 6)).toEqual([]);
});
it('validates compact entries and indexes unique keys', () => {
  expect(englishIndex.size).toBeGreaterThanOrEqual(600);
  expect(englishIndex.size).toBe(englishCoreLexicon.length);
  for (const e of englishCoreLexicon) {
    expect(e.w && e.ipa && e.pos && e.cefr && e.defs[0]?.en && e.defs[0].zh && e.ex).toBeTruthy();
    expect(e.freq).toBeGreaterThanOrEqual(1);
    expect(e.freq).toBeLessThanOrEqual(6);
  }
});
it('registers and renders offline results with no network access', async () => {
  const providers = getEnabledProviders({
    settings: { providerOrder: [], providerEnabled: {} },
    dictionaries: [],
  });
  expect(providers).toContain(builtinEnglishProvider);
  const container = document.createElement('div');
  const ctx = { container, signal: new AbortController().signal };
  const fetch = vi.spyOn(globalThis, 'fetch');
  try {
    await builtinEnglishProvider.lookup('ubiquitous', ctx);
    expect(container.textContent).toMatch(/C2.*GRE.*无处不在/);
    await builtinEnglishProvider.lookup('unhappiness', ctx);
    expect(container.textContent).toMatch(/un \+ happy \+ ness.*MDict/);
    await builtinEnglishProvider.lookup('picked', {
      ...ctx,
      selection: { before: 'I ', after: ' the book up.' },
    });
    expect(container.textContent).toContain('pick up');
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
