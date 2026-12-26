import { detectPhrases as detectPhrasesInContext } from '@/services/dictionaries/phraseDetector';
import { toParentViewportPoint } from './annotatorUtil';

// A paginated iframe can span the whole chapter. Only gesture zones use the
// visible pane's coordinates. Carets and glyph boxes stay in the iframe.
export function getVisibleReadingPoint(doc: Document, clientX: number, clientY: number) {
  const win = doc.defaultView;
  const frame = win?.frameElement;
  if (!frame) {
    return {
      x: clientX,
      y: clientY,
      width: win?.innerWidth || doc.documentElement.clientWidth,
      height: win?.innerHeight || doc.documentElement.clientHeight,
    };
  }
  const point = toParentViewportPoint(doc, clientX, clientY);
  const root = frame.getRootNode();
  const host = 'host' in root ? (root.host as Element) : null;
  const rect = host?.getBoundingClientRect() ?? frame.parentElement?.getBoundingClientRect();
  if (rect && rect.width > 0 && rect.height > 0) {
    return {
      x: point.x - rect.left,
      y: point.y - rect.top,
      width: rect.width,
      height: rect.height,
    };
  }
  const parent = frame.ownerDocument?.defaultView ?? window;
  return { ...point, width: parent.innerWidth, height: parent.innerHeight };
}

type ReadingPoint = ReturnType<typeof getVisibleReadingPoint>;

export function inTapLookupZone({ x, y, width, height }: ReadingPoint, marginPct = 18) {
  const margin = (width * Math.max(0, Math.min(50, marginPct))) / 100;
  return x >= margin && x <= width - margin && y < height * 0.92;
}

interface TapOptions {
  tapZoneMarginPct?: number;
  altKey?: boolean;
  ignoreMarginZone?: boolean;
  autoDetectPhrases?: boolean;
}

export function resolveTapLookupAtPoint(
  doc: Document,
  clientX: number,
  clientY: number,
  viewport: number | ReadingPoint = getVisibleReadingPoint(doc, clientX, clientY),
  options: TapOptions = {},
) {
  const point =
    typeof viewport !== 'number'
      ? viewport
      : doc.defaultView?.frameElement
        ? getVisibleReadingPoint(doc, clientX, clientY)
        : { x: clientX, y: clientY, width: viewport, height: Infinity };
  if (
    !options.altKey &&
    !options.ignoreMarginZone &&
    !inTapLookupZone(point, options.tapZoneMarginPct)
  )
    return null;
  const caret = doc.caretRangeFromPoint?.(clientX, clientY);
  const pos = !caret ? doc.caretPositionFromPoint?.(clientX, clientY) : null;
  const node = caret?.startContainer ?? pos?.offsetNode;
  const offset = caret?.startOffset ?? pos?.offset;
  if (
    !node ||
    node.nodeType !== 3 ||
    offset == null ||
    node.parentElement?.closest('a,rt,script,style,button,[contenteditable]')
  )
    return null;
  const text = node.textContent ?? '';
  // A caret can fall just after the last glyph. Check the actual ink box
  // before accepting that boundary, especially on wrapped lines.
  for (const match of text.matchAll(/\b[a-z]+(?:['’\-‑][a-z]+)*\b/gi)) {
    const start = match.index,
      word = match[0],
      end = start + word.length;
    if (offset < start || offset > end) continue;
    const range = doc.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const boxes = Array.from(range.getClientRects?.() ?? []);
    if (!boxes.length) boxes.push(range.getBoundingClientRect());
    const rect = boxes.find(
      (r) =>
        r.right > r.left &&
        r.bottom > r.top &&
        clientX >= r.left &&
        clientX < r.right &&
        clientY >= r.top - 2 &&
        clientY <= r.bottom + 2,
    );
    if (!rect) return null;
    const block =
      node.parentElement?.closest('p,li,blockquote,h1,h2,h3,h4,h5,h6') ?? node.parentElement;
    let context = text,
      index = start;
    if ((block && block.firstChild !== node) || (block && node.nextSibling)) {
      const prefix = doc.createRange();
      prefix.selectNodeContents(block);
      prefix.setEnd(node, start);
      index = prefix.toString().length;
      context = block.textContent ?? text;
    }
    const left =
      context
        .slice(0, index)
        .split(/[.!?\n]/)
        .pop() ?? '';
    const right = context.slice(index).match(/^[^.!?\n]*[.!?]?/)?.[0] ?? word;
    const from = Math.max(
      0,
      left.length - Math.max(0, 250 - Math.min(right.length, Math.max(125, word.length))),
    );
    const sentence = (left + right).slice(from, from + 250).trim();
    const wordStart = left.slice(from).trimStart().length;
    return {
      word,
      sentence,
      range,
      rect,
      detectedPhrases:
        options.autoDetectPhrases === false
          ? []
          : detectPhrasesInContext(sentence, wordStart, word.length),
    };
  }
  return null;
}
