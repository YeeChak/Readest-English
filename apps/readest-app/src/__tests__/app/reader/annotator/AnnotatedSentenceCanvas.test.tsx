import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getUnifiedAIService, useAIUnifiedStore as ai } from '@/services/ai/unified';
import SyntaxAnalysisView from '@/app/reader/components/annotator/SyntaxAnalysisView';
import AnnotatedSentenceCanvas, {
  buildAnnotatedTree,
  computeConnectorArc,
  planInk,
} from '@/app/reader/components/annotator/AnnotatedSentenceCanvas';

vi.mock('@/hooks/useTranslation', () => ({ useTranslation: () => (s: string) => s }));
vi.mock('@/i18n/i18n', () => ({ default: { language: 'en' } }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  ai.setState(ai.getInitialState(), true);
});

const sentence = 'I know that she left when it rained.';
const literalStructure = {
  subject: 'I',
  verb: 'KNOW',
  object: 'that she left when it rained',
  coreMeaning: '',
};
const clauses = [
  { role: 'main', text: 'I know', functionNote: 'statement' },
  {
    role: 'object clause',
    text: literalStructure.object,
    functionNote: 'what I know',
    parentIndex: 0,
  },
  { role: '状语从句', text: 'when it rained', functionNote: 'time', parentIndex: 1 },
];

test('overlaps marks in reading order and bounds the total stagger on long sentences', () => {
  const tree = buildAnnotatedTree(sentence, literalStructure, clauses);
  const steps = planInk(tree);
  expect(steps.map((s) => s.role)).toEqual(['subject', 'predicate', 'clause', 'object', 'clause']);
  expect(steps[1]!.delay).toBeGreaterThan(steps[0]!.delay);
  const long = planInk(Array(10).fill(tree).flat());
  expect(long.at(-1)!.delay).toBeLessThan(long[0]!.duration);
  expect(planInk(tree, true).map((s) => s.role)).toEqual(['subject', 'predicate']);
});

test('connects top centers relative to the stage and bounds wrapped curves and arrows', () => {
  const stage = new DOMRect(100, 50, 220, 120);
  const parent = new DOMRect(110, 70, 60, 18);
  const child = new DOMRect(240, 70, 40, 18);
  const arc = computeConnectorArc(stage, child, parent)!;
  expect(arc).toMatchObject({ width: 220, height: 120 });
  expect(arc.curvePath).toMatch(/^M160 20 Q100 (\d+(?:\.\d+)?) 40 20$/);
  expect(arc.arrowPath).toContain('L40 20');
  const wrapped = computeConnectorArc(stage, new DOMRect(310, 155, 20, 15), parent)!;
  expect(wrapped.curvePath).toMatch(/^M214 105 C.* 40 20$/);
  for (const { curvePath, arrowPath } of [arc, wrapped]) {
    expect(arrowPath).toMatch(/^M.+ L40 20 L.+$/);
    for (const path of [curvePath, arrowPath]) {
      const coords = path
        .replace(/[MQCL]/g, '')
        .split(' ')
        .map(Number);
      coords.forEach((value, i) => {
        expect(value).toBeGreaterThanOrEqual(6);
        expect(value).toBeLessThanOrEqual(i % 2 ? 114 : 214);
      });
    }
  }
  expect(computeConnectorArc(stage, new DOMRect(), parent)).toBeNull();
  expect(computeConnectorArc(stage, child, new DOMRect(110, 70, 60, 0))).toBeNull();
  expect(computeConnectorArc(stage, new DOMRect(117, 70, 60, 18), parent)).toBeNull();
});

test('pen preview draws the link, tracks stage resize and clears on leave', async () => {
  let resize: () => void;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = observe;
      disconnect = disconnect;
      constructor(callback: () => void) {
        resize = callback;
      }
    },
  );
  const { container } = render(<AnnotatedSentenceCanvas sentence={sentence} clauses={clauses} />);
  const stage = container.querySelector('.rf-sa-stage')!;
  const parent = stage.querySelector('[data-clause-index="0"]')!;
  const child = stage.querySelector('[data-clause-index="1"]')!;
  const measure = vi
    .spyOn(stage, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 300, 90));
  vi.spyOn(parent, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 60, 16));
  const bounds = vi
    .spyOn(child, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(110, 20, 80, 16));
  expect(measure).not.toHaveBeenCalled();
  fireEvent.pointerEnter(child, { pointerType: 'pen' });
  const arc = await screen.findByTestId('clause-connector-arc');
  expect(observe).toHaveBeenCalledWith(stage);
  expect(arc.querySelectorAll('path[pathLength="1"]')).toHaveLength(2);
  const curve = arc.querySelector('path')!;
  expect(curve.getAttribute('d')).toMatch(/^M150 20 Q/);
  bounds.mockReturnValue(new DOMRect(50, 55, 80, 16));
  resize!();
  resize!();
  await waitFor(() => expect(curve.getAttribute('d')).toMatch(/^M90 55 C/));
  expect(measure).toHaveBeenCalledTimes(2);
  fireEvent.pointerLeave(child, { pointerType: 'pen' });
  expect(screen.queryByTestId('clause-connector-arc')).toBeNull();
  expect(disconnect).toHaveBeenCalledOnce();
});

test('touch taps pin without mouse compatibility previews, then pen and mouse can hover', () => {
  const onHoverClause = vi.fn();
  const { container } = render(
    <AnnotatedSentenceCanvas sentence={sentence} clauses={clauses} onHoverClause={onHoverClause} />,
  );
  const span = container.querySelector('.rf-cl')!;
  fireEvent.pointerEnter(span, { pointerType: 'touch' });
  fireEvent.pointerDown(span, { pointerType: 'touch' });
  fireEvent.mouseEnter(span);
  fireEvent.click(span);
  fireEvent.mouseLeave(span);
  expect(onHoverClause).not.toHaveBeenCalled();
  expect(span.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(span);
  expect(span.getAttribute('aria-pressed')).toBe('false');
  for (const pointerType of ['pen', 'mouse']) {
    fireEvent.pointerEnter(span, { pointerType });
    expect(onHoverClause).toHaveBeenLastCalledWith(1);
    fireEvent.pointerLeave(span, { pointerType });
    expect(onHoverClause).toHaveBeenLastCalledWith(undefined);
  }
});

test('arrow keys move focus through clickable clauses including nested spans', () => {
  const { container } = render(<AnnotatedSentenceCanvas sentence={sentence} clauses={clauses} />);
  const [main, parent, child] = container.querySelectorAll<HTMLElement>('[data-clause-index]');
  main!.focus();
  fireEvent.keyDown(main!, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(parent);
  fireEvent.keyDown(parent!, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(child);
  fireEvent.keyDown(child!, { key: 'ArrowLeft' });
  expect(document.activeElement).toBe(parent);
});

test.each([
  ['went / got', ['went', 'got']],
  ['went; got', ['went', 'got']],
  ['went, got', ['went', 'got']],
  ['went into town and got', ['went into town and got']],
  ['went into town and got drunk, then left', ['went into town and got drunk, then left']],
] as const)('marks predicate %s, preferring a full match', (verb, expected) => {
  const { container } = render(
    <AnnotatedSentenceCanvas
      sentence='Jones went into town and got drunk, then left.'
      literalStructure={{ subject: 'Jones', verb }}
    />,
  );
  expect(
    Array.from(
      container.querySelectorAll('.rf-sa-sentence .rf-role-predicate'),
      (node) => node.textContent,
    ),
  ).toEqual(expected);
});

test('canvas previews and pins the matching breakdown row, and follows external previews', async () => {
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
  vi.spyOn(getUnifiedAIService(), 'analyzeComplexSentence').mockResolvedValue({
    naturalTranslation: '译文',
    literalStructure: { ...literalStructure, object: '  ', coreMeaning: 'I know' },
    clauses,
    grammarPoints: [],
    idiomsAndCollocations: [],
    keyVocabulary: [],
  });
  const { container } = render(<SyntaxAnalysisView sentence={sentence} targetLang='zh' />);
  const row = await screen.findByRole('button', { name: /object clause/ });
  expect(row.closest('.rf-clause-row')).toBeTruthy();
  expect(row.querySelector('[aria-hidden="true"]')?.textContent).toBe('↳');
  expect(
    container.querySelector('.rf-sa-legend .rf-role-object')?.closest('button')?.disabled,
  ).toBe(true);
  const css = readFileSync('src/styles/fluid-motion.css', 'utf8');
  expect(css).not.toMatch(/\.rf-(?:clause-row|sa-note)[^{]*\{[^}]*border-(?:inline-start|left)/);
  expect(row.querySelector('.rf-pill-clause')?.textContent).toBe('object clause');
  expect(screen.getByText('main').classList.contains('rf-pill-main')).toBe(true);
  for (const [label, role] of Object.entries({
    Subject: 'subject',
    Verb: 'predicate',
    'Core Meaning': 'complement',
  })) {
    expect(screen.getAllByText(label).some((el) => el.classList.contains('rf-pill-' + role))).toBe(
      true,
    );
  }
  const span = container.querySelector<HTMLElement>('.rf-cl')!;
  expect(span).toBeTruthy();
  fireEvent.mouseEnter(span);
  expect(row.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(span);
  fireEvent.mouseLeave(span);
  expect(row.getAttribute('aria-pressed')).toBe('true');
  const main = screen.getByText('main').closest('button')!;
  fireEvent.mouseEnter(main);
  expect(span.dataset['selected']).toBe('false');
  fireEvent.mouseLeave(main);
  expect(span.dataset['selected']).toBe('true');
});

test('reopens wrapped analysis from cache and refreshes only the requested result', async () => {
  ai.getState().upsertProfile({
    id: 'model',
    name: 'Provider',
    apiKey: 'test',
    kind: 'openai-compatible',
    baseUrl: 'https://example.com/v1',
    enabled: true,
    updatedAt: 1,
    defaultModel: 'model',
  });
  ai.getState().setTaskRoute('grammar_analysis', { primaryProfileId: 'model', fallbackChain: [] });
  ai.getState().upsertProfile({
    id: 'other',
    name: 'Second provider',
    kind: 'openai-compatible',
    baseUrl: 'https://other.example.com/v1',
    apiKey: 'test',
    enabled: true,
    updatedAt: 1,
    defaultModel: 'alpha',
    availableModels: ['alpha', 'beta'],
  });
  const fetch = vi.fn();
  for (const naturalTranslation of ['original', 'refreshed', 'deep analysis']) {
    const content = JSON.stringify({ naturalTranslation, literalStructure, clauses });
    const event = JSON.stringify({ choices: [{ delta: { content } }] });
    fetch.mockResolvedValueOnce(new Response('data: ' + event + '\n\n'));
  }
  vi.stubGlobal('fetch', fetch);
  const view = render(<SyntaxAnalysisView sentence={sentence} targetLang='zh' />);
  await screen.findByText('Reanalyze');
  const wrapped = sentence.replace('she left', 'she\nleft');
  view.rerender(<SyntaxAnalysisView sentence={wrapped} targetLang='zh' />);
  await screen.findByText('Cache hit');
  expect(view.container.querySelector('.rf-role-object')?.textContent).toContain('she\nleft');
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.click(await screen.findByText('Reanalyze'));
  await screen.findByText('refreshed');
  expect(screen.queryByText('Cache hit')).toBeNull();
  view.rerender(<SyntaxAnalysisView sentence={sentence} targetLang='zh' />);
  await screen.findByText('Cache hit');
  expect(screen.getByText('refreshed')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(2);

  const depth = screen.getByTestId('syntax-thinking-select');
  fireEvent.change(depth, { target: { value: 'high' } });
  fireEvent.change(screen.getByLabelText('Provider'), { target: { value: 'other' } });
  fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'beta' } });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.getByText('refreshed')).toBeTruthy();
  fireEvent.click(screen.getByText('Reanalyze'));
  await screen.findByText('deep analysis');
  expect(String(fetch.mock.lastCall![0])).toContain('other.example.com');
  expect(JSON.parse(fetch.mock.lastCall![1].body).model).toBe('beta');
  expect(ai.getState().routes.grammar_analysis?.primaryProfileId).toBe('model');
  expect(JSON.parse(fetch.mock.lastCall![1].body).reasoning_effort).toBe('high');
  expect(screen.queryByText('Cache hit')).toBeNull();
  view.rerender(<SyntaxAnalysisView sentence={wrapped} targetLang='zh' />);
  expect((screen.getByLabelText('Provider') as HTMLSelectElement).value).toBe('model');
  await screen.findByText('Cache hit');
  expect(screen.getByText('refreshed')).toBeTruthy();
  expect(fetch).toHaveBeenCalledTimes(3);
});

test('only slices the source even with repeated, missing, crossing and nested ranges', () => {
  const tree = buildAnnotatedTree(sentence, literalStructure, [
    ...clauses,
    { text: 'know that', role: 'modifier', functionNote: '' },
    { text: 'absent', role: 'relative clause', functionNote: '' },
  ]);
  const orders: number[] = [];
  function flatten(nodes: typeof tree): string {
    return nodes
      .map((node) => {
        if (!node.role) return node.text;
        orders.push(node.strokeOrder);
        return flatten(node.children);
      })
      .join('');
  }
  expect(flatten(tree)).toBe(sentence);
  expect(orders).toEqual([0, 1, 2, 3, 4, 5]);
  const repeated = buildAnnotatedTree('猫  爱猫！', { subject: '猫', verb: '爱', object: '猫' });
  expect(flatten(repeated)).toBe('猫  爱猫！');
  expect(repeated.map((part) => part.role)).toEqual([
    'subject',
    undefined,
    'predicate',
    'object',
    undefined,
  ]);
});

test('matches split subjects as whole words and keeps both repeated verbs', () => {
  const text = 'Winner of the prize, Feynman was a physicist, but he was also a writer.';
  const tree = buildAnnotatedTree(text, { subject: 'Feynman; he', verb: 'was; was' });
  expect(tree.filter((n) => n.role).map((n) => n.text)).toEqual(['Feynman', 'was', 'he', 'was']);
  expect(buildAnnotatedTree('The theme', { subject: 'he' }).some((n) => n.role)).toBe(false);
});

test('prefers the exact quote and matches repeated words inside their parent', () => {
  const tree = buildAnnotatedTree('we left. We left.', undefined, [
    { role: 'main', text: 'We left.', functionNote: '' },
    { role: '主语', text: 'We', parentIndex: 0, functionNote: '' },
    { role: '谓语', text: 'LEFT', parentIndex: 0, functionNote: '' },
  ]);
  expect(tree[0]?.text).toBe('we left. ');
  const main = tree[1];
  expect(main?.role && main.children.map((child) => child.role)).toEqual([
    'subject',
    undefined,
    'predicate',
    undefined,
  ]);
});

test('uses parent depth for separate fragments and caps the tint at three levels', () => {
  const tree = buildAnnotatedTree('abcd', undefined, [
    { role: 'main clause', text: 'a', functionNote: '' },
    { role: 'relative clause', text: 'b', functionNote: '', parentIndex: 0 },
    { role: '定语从句', text: 'c', functionNote: '', parentIndex: 1 },
    { role: '同位语从句', text: 'd', functionNote: '', parentIndex: 2 },
  ]);
  expect(tree.map((part) => part.role && part.depth)).toEqual([1, 1, 2, 3]);
});

test('never folds a sentence to just an ellipsis when the entire root is subordinate', () => {
  const text = 'That one person could do so much is hard to believe.';
  const { container, rerender } = render(
    <AnnotatedSentenceCanvas
      sentence={sentence}
      literalStructure={literalStructure}
      clauses={clauses}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Trunk Only' }));
  rerender(
    <AnnotatedSentenceCanvas
      sentence={text}
      literalStructure={{ subject: 'That one person could do so much', verb: 'is' }}
      clauses={[{ text, role: '主语从句', functionNote: '' }]}
    />,
  );
  const toggle = screen.getByRole('button', { name: 'Trunk Only' });
  expect(toggle.hasAttribute('disabled')).toBe(true);
  fireEvent.click(toggle);
  const line = container.querySelector('.rf-sa-sentence')!;
  expect(line.getAttribute('data-trunk')).toBe('false');
  expect(line.textContent).toBe(text);
});

test('draws nested clauses, trunk, pauses and replays without changing the sentence', () => {
  const { container } = render(
    <AnnotatedSentenceCanvas
      sentence={sentence}
      literalStructure={literalStructure}
      clauses={clauses}
    />,
  );
  const line = container.querySelector('.rf-sa-sentence')!;
  const legend = container.querySelector('.rf-sa-legend')!;
  expect(legend.querySelector('.rf-role-subject')?.textContent).toBe('Subject');
  expect(legend.querySelector('.rf-role-predicate')?.textContent).toBe('Verb');
  expect(legend.querySelector('.rf-role-object')?.textContent).toBe('Object');
  expect(legend.querySelector('.rf-role-adverbial')?.textContent).toContain('Modifier');
  expect(legend.querySelector('.rf-role-clause')?.textContent).toBe('Clause');
  expect(line.textContent).toBe(sentence);
  expect(line.querySelector('.rf-role-subject')?.textContent).toBe('I');
  expect(line.querySelector('.rf-role-predicate')?.textContent).toBe('know');
  expect(line.querySelector('.rf-role-object')?.textContent).toBe(literalStructure.object);
  expect(line.querySelector('.rf-cl .rf-cl[data-depth="2"]')?.textContent).toBe('when it rained');
  expect(line.querySelector('.rf-sl')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pause Slashes' }));
  expect(screen.getByRole('button', { name: 'Pause Slashes', pressed: true })).toBeTruthy();
  expect(line.querySelector('.rf-sl path[pathLength="1"]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Trunk Only' }));
  expect(line.getAttribute('data-trunk')).toBe('true');
  expect(line.querySelector('.rf-cl[data-subordinate="true"]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
  expect(container.querySelector('.rf-sa-sentence')).toBe(line);
  expect(container.querySelector('.rf-sa-sentence')?.textContent).toBe(sentence);
});

test('picks all pieces of a split predicate and clears focus without rebuilding the text', () => {
  const { container } = render(
    <AnnotatedSentenceCanvas
      sentence='He came and left.'
      literalStructure={{ subject: 'He', verb: 'came / left' }}
    />,
  );
  const verb = screen.getByRole('button', { name: 'Verb' });
  fireEvent.click(verb);
  expect(
    Array.from(container.querySelectorAll('[data-focused="true"]'), (n) => n.textContent),
  ).toEqual(['came', 'left']);
  expect((screen.getByRole('button', { name: 'Object' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'He' }));
  expect(container.querySelector('[data-focused="true"]')?.textContent).toBe('He');
  fireEvent.click(screen.getByRole('button', { name: 'Subject' }));
  expect(container.querySelector('[data-focused="true"]')).toBeNull();
});

test('standalone canvas returns from a nested preview to a pinned clause', () => {
  const { container } = render(<AnnotatedSentenceCanvas sentence={sentence} clauses={clauses} />);
  const parent = container.querySelector('.rf-cl')!;
  const child = parent.querySelector('.rf-cl')!;
  fireEvent.click(parent);
  fireEvent.mouseEnter(child);
  expect(child.getAttribute('data-selected')).toBe('true');
  fireEvent.mouseLeave(child, { relatedTarget: parent });
  expect(parent.getAttribute('data-selected')).toBe('true');
  fireEvent.mouseLeave(parent);
  expect(parent.getAttribute('data-selected')).toBe('true');
  fireEvent.click(parent);
  expect(container.querySelector('.rf-sa-sentence[data-tip-active="false"]')).toBeTruthy();
});

test('streams from a clean sentence into interactive marks and a spotlight', () => {
  const onSelectClause = vi.fn();
  const onHoverClause = vi.fn();
  const props = { sentence, loading: true, onSelectClause, onHoverClause };
  const { container, rerender } = render(<AnnotatedSentenceCanvas {...props} />);
  expect(screen.getByText(sentence)).toBeTruthy();
  expect(container.querySelector('.rf-sa-skel')).toBeTruthy();
  const css = readFileSync('src/styles/fluid-motion.css', 'utf8');
  expect(css).toMatch(/\.rf-sa-skel\s*\{[^}]*animation: rf-shimmer/);
  const marks = [
    { role: '引导词', text: 'that', functionNote: 'introduces a clause' },
    { role: 'modifier', text: 'when it rained', functionNote: 'time' },
  ];
  rerender(<AnnotatedSentenceCanvas {...props} clauses={marks.slice(0, 1)} />);
  const first = container.querySelector('.rf-role-connector');
  rerender(<AnnotatedSentenceCanvas {...props} clauses={marks} />);
  expect(container.querySelector('.rf-role-connector')).toBe(first);
  expect(container.querySelector('.rf-sa-skel')).toBeNull();
  expect(container.querySelector('.rf-role-adverbial')?.textContent).toBe('when it rained');
  expect(container.querySelector('.rf-sa-ink')).toBeTruthy();
  const oval = container.querySelector('.rf-role-connector')!;
  fireEvent.mouseEnter(oval);
  expect(onHoverClause).toHaveBeenCalledWith(0);
  fireEvent.click(oval);
  expect(onSelectClause).toHaveBeenCalledWith(0);
  rerender(<AnnotatedSentenceCanvas {...props} clauses={marks} activeClauseIndex={0} />);
  expect(container.querySelector('.rf-sa-sentence[data-tip-active="true"]')).toBeTruthy();
  expect(container.querySelector('.rf-reveal')?.textContent).toContain('introduces a clause');
  fireEvent.mouseLeave(oval);
  expect(onHoverClause).toHaveBeenLastCalledWith(undefined);
  fireEvent.keyDown(screen.getByRole('button', { name: 'when it rained' }), { key: 'Enter' });
  expect(onSelectClause).toHaveBeenLastCalledWith(1);
});
