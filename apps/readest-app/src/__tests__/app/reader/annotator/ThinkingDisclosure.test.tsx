import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import ThinkingDisclosure from '@/app/reader/components/annotator/ThinkingDisclosure';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: { seconds: number }) =>
    key.replace('{{seconds}}', String(options?.seconds)),
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test('shows live reasoning, then collapses and freezes the elapsed time', () => {
  vi.useFakeTimers();
  const { rerender } = render(<ThinkingDisclosure reasoning=' ' active />);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<ThinkingDisclosure reasoning='first' active />);
  const header = screen.getByRole('button', { expanded: true });
  act(() => vi.advanceTimersByTime(2200));
  expect(header.textContent).toContain('Thinking… 2s');
  rerender(<ThinkingDisclosure reasoning='first and second' active={false} />);
  act(() => vi.advanceTimersByTime(5000));
  expect(header.textContent).toContain('Thought for 2s');
  expect(header.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(header);
  expect(header.getAttribute('aria-expanded')).toBe('true');
});

test('keeps a manual expansion through completion and respects scrolling up', () => {
  const { rerender } = render(<ThinkingDisclosure reasoning='first' active />);
  const header = screen.getByRole('button');
  fireEvent.click(header);
  expect(header.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(header);
  const body = screen.getByText('first');
  Object.defineProperty(body, 'scrollHeight', { value: 300 });
  rerender(<ThinkingDisclosure reasoning='second' active />);
  expect(body.scrollTop).toBe(300);
  fireEvent.scroll(body, { target: { scrollTop: 10 } });
  rerender(<ThinkingDisclosure reasoning='third' active />);
  expect(body.scrollTop).toBe(10);
  rerender(<ThinkingDisclosure reasoning='third' active={false} />);
  expect(header.getAttribute('aria-expanded')).toBe('true');
});
