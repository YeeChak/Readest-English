import { readFileSync } from 'node:fs';
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useAIUnifiedStore as ai, getUnifiedAIService } from '@/services/ai/unified';
import SyntaxAnalysisView from '@/app/reader/components/annotator/SyntaxAnalysisView';
vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  ai.setState(ai.getInitialState(), true);
});
test('clause preview and pin highlight the skeleton and parent, words save once', async () => {
  ai.getState().upsertProfile({
    id: 'local',
    name: 'Local',
    apiKey: '',
    kind: 'ollama',
    baseUrl: 'http://localhost:11434',
    enabled: true,
    updatedAt: 1,
    defaultModel: 'model',
  });
  ai.getState().setTaskRoute('grammar_analysis', { primaryProfileId: 'local', fallbackChain: [] });
  const word = { word: 'know', lemma: 'know', pos: 'verb', contextualMeaning: 'understand' };
  vi.spyOn(getUnifiedAIService(), 'analyzeComplexSentence').mockResolvedValue({
    naturalTranslation: '我知道他来了',
    literalStructure: { subject: 'I', verb: 'know', object: 'he came', coreMeaning: 'awareness' },
    clauses: [
      { role: 'main', text: 'I know', functionNote: 'statement' },
      { role: 'object clause', text: 'he came', functionNote: 'complement', parentIndex: 0 },
    ],
    grammarPoints: [{ pattern: 'that', explanation: 'optional', example: 'I know that he came' }],
    idiomsAndCollocations: [],
    keyVocabulary: [word],
  });
  const save = vi.fn();
  render(<SyntaxAnalysisView sentence='I know he came' targetLang='zh' onSaveWord={save} />);
  const child = await screen.findByRole('button', { name: /object clause/ });
  const note = screen.getByText('complement').closest('.rf-reveal');
  fireEvent.mouseEnter(child);
  expect(screen.getAllByText('Object').some((el) => el.dataset['selected'] === 'true')).toBe(true);
  expect(screen.getByText('main').closest('button')?.parentElement?.dataset['selected']).toBe(
    'true',
  );
  expect(note?.getAttribute('aria-hidden')).toBe('false');
  fireEvent.mouseLeave(child);
  expect(note?.getAttribute('aria-hidden')).toBe('true');
  fireEvent.click(child);
  expect(child.getAttribute('aria-pressed')).toBe('true');
  const grammar = screen.getByRole('button', { name: 'Grammar Patterns' });
  fireEvent.click(grammar);
  expect(grammar.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByText('Save'));
  expect(save).toHaveBeenCalledWith(word);
  expect(screen.getByText(/Saved/).closest('button')?.disabled).toBe(true);
  expect(child.closest('.rf-fluid-enter')).toBeTruthy();
});
test('reduced motion removes entrance, indicator and accordion motion', () => {
  const css = readFileSync('src/styles/fluid-motion.css', 'utf8').split(
    'prefers-reduced-motion: reduce',
  )[1]!;
  for (const token of [
    '.rf-fluid-enter',
    '.rf-loading-dots',
    '.rf-reveal',
    '.rf-tab-pill',
    'animation: none',
    'transition: none',
  ])
    expect(css).toContain(token);
});
