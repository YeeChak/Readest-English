// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { renderPrompt } from '@/services/ai/unified/prompts';
import {
  chapterText,
  passageChunks,
  askChapter,
  translateChapter,
} from '@/services/ai/unified/chapter';
import { runTask, translateWithContext } from '@/services/ai/unified/analyzer';

vi.mock('@/services/ai/unified/analyzer', () => ({
  runTask: vi.fn(),
  translateWithContext: vi.fn(),
}));

it('limits book questions to relevant excerpts, including late matches', async () => {
  const doc = new DOMParser().parseFromString(
    '<p>Opening</p><script>hidden</script><p>Next</p>',
    'text/html',
  );
  expect(chapterText(doc)).toBe('Opening\n\nNext');
  vi.mocked(runTask).mockResolvedValue({
    result: 'answer',
    cached: true,
    providerId: 'test',
    model: 'test',
    usedFallback: false,
    latencyMs: 0,
  });
  const show = vi.fn();
  await askChapter('Opening '.repeat(900) + 'Nobel Prize', 'Nobel?', { targetLang: 'zh' }, show);
  const request = vi.mocked(runTask).mock.calls[0]![0];
  expect(request.task).toBe('chat_rag');
  expect(renderPrompt(request).system).toContain(
    'Answer the question directly in Simplified Chinese',
  );
  expect(request.text).toContain('Nobel Prize');
  expect(JSON.parse(request.text).excerpts.length).toBeLessThanOrEqual(4);
  expect(show).toHaveBeenCalledWith('answer');
});

it('keeps Unicode intact and cancels before the next chapter translation request', async () => {
  const parts = passageChunks('x'.repeat(2799) + '👋end');
  expect(parts[1]).toBe('👋end');
  const controller = new AbortController();
  vi.mocked(translateWithContext).mockImplementation(async () => {
    controller.abort();
    return 'done';
  });
  await expect(
    translateChapter(parts, { targetLang: 'zh', signal: controller.signal }, vi.fn()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(translateWithContext).toHaveBeenCalledTimes(1);
  expect(translateWithContext).toHaveBeenCalledWith(
    expect.objectContaining({ mode: 'full', text: parts[0] }),
  );
});
