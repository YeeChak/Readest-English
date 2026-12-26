export interface SpeechSegment {
  text: string;
  start: number;
  end: number;
}

// Offsets are UTF-16 indices, just like DOM Range and String.slice.
export function segmentText(text: string): SpeechSegment[] {
  const parts: SpeechSegment[] = [];
  let start = 0;
  while (start < text.length) {
    let end = text.length;
    if (end - start > 220) {
      const window = text.slice(start, start + 221);
      const breaks: number[] = [];
      for (const m of window.matchAll(/[.!?;:—,。！？；：，、]+["'”’»）)]*/gu)) {
        const i = m.index;
        const before = window.slice(0, i + 1);
        if (
          /[.,:]/.test(m[0][0]!) &&
          /\d/.test(window[i - 1] ?? '') &&
          /\d/.test(window[i + 1] ?? '')
        )
          continue;
        if (
          window[i] === '.' &&
          (/\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|vs|etc|[a-z]|e\.g|i\.e|(?:[a-z]\.)+[a-z])\.$/i.test(
            before,
          ) ||
            /\w/.test(window[i + 1] ?? ''))
        )
          continue;
        if (i + m[0].length <= 220) breaks.push(i + m[0].length);
      }
      const limit = start ? 220 : 120;
      let cut =
        breaks.filter((i) => i <= limit).at(-1) ??
        breaks.at(-1) ??
        window.slice(0, limit + 1).search(/\s+\S*$/u);
      if (cut <= 0) cut = limit;
      if (/[\uD800-\uDBFF]/.test(window[cut - 1]!)) cut--;
      end = start + cut;
    }
    parts.push({ text: text.slice(start, end), start, end });
    start = end;
  }
  return parts;
}
