/**
 * The dictionary sheet's definitions can be selected (#7731). The sheet renders
 * inside the reader page, which is `select-none`, so its text stays
 * unselectable unless the body turns selection back on. Only the real
 * stylesheet resolves that cascade, so this runs as a browser test.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

import type { DictionaryProvider } from '@/services/dictionaries/types';

// Dialog's shell, keeping the classes it puts on its box and its content.
vi.mock('@/components/Dialog', () => ({
  default: ({
    children,
    header,
    className,
    contentClassName,
  }: {
    children: ReactNode;
    header?: ReactNode;
    className?: string;
    contentClassName?: string;
  }) => (
    <dialog open className={className}>
      <div className='modal-box'>
        {header}
        <div className={contentClassName}>{children}</div>
      </div>
    </dialog>
  ),
}));
vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (s: string) => s,
}));
vi.mock('@/services/tts/wordPronouncer', () => ({
  pronounceWord: vi.fn(),
  warmWordAudio: vi.fn(),
  cancelWordPronounce: vi.fn(),
}));
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ envConfig: { getAppService: vi.fn() }, appService: {} }),
}));

const answer: DictionaryProvider = {
  id: 'builtin:context',
  kind: 'builtin',
  label: 'Context Dictionary',
  async lookup(word, ctx) {
    const p = document.createElement('p');
    p.textContent = `In this passage, '${word}' refers to the start of the story.`;
    ctx.container.append(p);
    return { ok: true, headword: word, sourceLabel: 'AI' };
  },
};
const providers = [answer];
vi.mock('@/services/dictionaries/registry', () => ({
  getEnabledProviders: () => providers,
  __resetRegistryForTests: vi.fn(),
  evictProvider: vi.fn(),
}));

const { default: DictionarySheet } = await import(
  '@/app/reader/components/annotator/DictionarySheet'
);
await import('@/styles/globals.css');

afterEach(() => {
  cleanup();
  providers.splice(1);
});

it('fits long dictionary names and a long word without clipping the controls', async () => {
  for (const id of ['a', 'b', 'c', 'd']) {
    providers.push({
      id,
      kind: 'stardict',
      label: id.repeat(80),
      async lookup(word, ctx) {
        ctx.container.textContent = id;
        return { ok: true, headword: word };
      },
    });
  }
  render(
    <DictionarySheet word={'internationalization'.repeat(4)} lang='en' onDismiss={() => {}} />,
  );
  const picker = await screen.findByLabelText('Switch dictionary');
  const box = picker.closest<HTMLElement>('.modal-box')!;
  const title = screen.getByTestId('dict-title');
  const buttons = box.querySelectorAll('button.dict-source');
  expect(buttons.length).toBe(3);
  for (const width of [280, 320, 380, 640]) {
    box.style.width = width + 'px';
    box.style.maxWidth = 'none';
    box.style.padding = '0';
    const rect = box.getBoundingClientRect();
    for (const item of [title, ...buttons, picker, screen.getByLabelText('Speak')]) {
      const { left, right, width } = item.getBoundingClientRect();
      expect(left).toBeGreaterThanOrEqual(rect.left);
      expect(right).toBeLessThanOrEqual(rect.right);
      expect(width).toBeGreaterThan(32);
    }
  }
});

describe('DictionarySheet — text selection (#7731)', () => {
  it('lets the definition be selected inside the select-none reader page', async () => {
    render(
      <div className='reader-page select-none'>
        <DictionarySheet word='beginning' onDismiss={() => {}} />
      </div>,
    );
    const definition = await screen.findByText(/refers to the start of the story/);
    await waitFor(() => expect(getComputedStyle(definition).userSelect).toBe('text'));
  });

  // A real drag selects part of the answer, and the click that ends it doesn't
  // fold the card back.
  it('keeps the card open when a drag selects part of the definition', async () => {
    render(
      <div className='reader-page select-none'>
        <DictionarySheet word='beginning' onDismiss={() => {}} />
      </div>,
    );
    const definition = await screen.findByText(/refers to the start of the story/);
    const card = screen.getByTestId('dict-card');
    await waitFor(() => expect(card.getAttribute('aria-expanded')).toBe('true'));
    // Aim at glyphs. The midpoint of a wrapping paragraph can fall in the
    // leading between two lines or beyond the short final line.
    const range = document.createRange();
    range.selectNodeContents(definition);
    const line = range.getClientRects()[0]!;
    const box = definition.getBoundingClientRect();
    const x = line.left - box.left;
    const y = line.top - box.top + line.height / 2;

    await userEvent.dragAndDrop(definition, definition, {
      sourcePosition: { x: x + 4, y },
      targetPosition: { x: x + line.width / 2, y },
    });

    const selected = document.getSelection()?.toString() ?? '';
    expect(selected.length).toBeGreaterThan(4);
    expect(definition.textContent).toContain(selected);
    expect(card.getAttribute('aria-expanded')).toBe('true');
  });
});
