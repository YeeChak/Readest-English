import { runTask, translateWithContext } from './analyzer';
import type { ReadingContext } from './types';

export function chapterText(doc: Document) {
  const root = (doc.body || doc.documentElement).cloneNode(true) as Element;
  root.querySelectorAll('script,style,noscript,[hidden],template').forEach((el) => el.remove());
  root
    .querySelectorAll('p,li,div,br,h1,h2,h3,h4,h5,h6,tr,blockquote')
    .forEach((el) => el.after('\n'));
  return (root.textContent || '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n\n')
    .trim();
}

export function passageChunks(text: string, limit = 2800) {
  const parts: string[] = [];
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + limit, text.length);
    if (end < text.length) {
      const window = text.slice(start, end);
      const boundary = Math.max(
        ...['\n', '。', '！', '？', '. ', '! ', '? '].map((mark) => window.lastIndexOf(mark)),
      );
      const split = boundary > limit / 2 ? boundary : window.lastIndexOf(' ');
      if (split > limit / 2) end = start + split + 1;
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    }
    const part = text.slice(start, end).trim();
    if (part) parts.push(part);
    start = end;
  }
  return parts;
}

// Prefer passages matching the question. Include the opening for general questions.
export function chapterEvidence(text: string, question: string) {
  const tokens = (s: string) => s.toLowerCase().match(/[\p{Script=Han}]|[\p{L}\p{N}]{2,}/gu) ?? [];
  const terms = new Set(tokens(question));
  return passageChunks(text, 800)
    .map((passage, index) => {
      const words = new Set(tokens(passage));
      return { passage, index, score: [...terms].filter((term) => words.has(term)).length };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .sort((a, b) => a.index - b.index)
    .map((x) => x.passage);
}

export async function askChapter(
  text: string,
  question: string,
  context: ReadingContext,
  show: (answer: string) => void,
) {
  const answer = await runTask({
    ...context,
    task: 'chat_rag',
    mode: 'chapter-question',
    text: JSON.stringify({ question, excerpts: chapterEvidence(text, question) }),
    onToken: (_, full) => show(full),
  });
  show(answer.result);
}

export async function translateChapter(
  parts: string[],
  context: ReadingContext,
  show: (answer: string, part: number) => void,
) {
  let completed = '';
  for (const [i, text] of parts.entries()) {
    context.signal?.throwIfAborted();
    show(completed, i + 1);
    let partial = '';
    const translation = await translateWithContext({
      ...context,
      mode: 'full',
      text,
      onChunk: (delta) => {
        partial += delta;
        show(completed + partial, i + 1);
      },
    });
    completed += translation + '\n\n';
    show(completed, i + 1);
  }
}
