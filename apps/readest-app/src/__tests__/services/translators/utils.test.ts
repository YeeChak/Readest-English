import { describe, expect, it, vi } from 'vitest';
import { splitTextIntoChunks, splitTextIntoSentenceChunks } from '@/services/translators/utils';

describe('splitTextIntoSentenceChunks', () => {
  it.each([
    ['word', 'abcdef \u0301more text', 10, 250],
    ['clause', 'abcdef, \u0301more text than this', 18, 12],
    ['sentence', 'Start. 🏿Alpha', 9, 250],
  ] as const)('keeps a grapheme spanning a preferred %s break intact', (_, text, limit, sentence) => {
    const chunks = splitTextIntoSentenceChunks(text, limit, sentence);
    expect(chunks.join('')).toBe(text);
    const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text);
    let offset = 0;
    for (const chunk of chunks) {
      expect(graphemes.containing(offset)?.index).toBe(offset);
      expect(chunk.length).toBeLessThanOrEqual(limit);
      offset += chunk.length;
    }
  });

  it('rejects a single cluster larger than the request limit', () => {
    expect(() => splitTextIntoChunks('test👨‍👩‍👧‍👧', 5)).toThrow('cannot fit a grapheme');
  });

  it('skips segmentation if neither provider limit can be reached', () => {
    const segment = vi.spyOn(Intl.Segmenter.prototype, 'segment');
    try {
      expect(splitTextIntoSentenceChunks('', 600, 250)).toEqual([]);
      expect(splitTextIntoSentenceChunks('One. Two.', 600, 250)).toEqual(['One. Two.']);
      expect(segment).not.toHaveBeenCalled();
    } finally {
      segment.mockRestore();
    }
  });

  // The paragraph from #8462 at Yandex's limits: 600-character requests,
  // sentences over 250 split at clauses.
  it('never cuts a sentence at the initials of A. D. or B. C.', () => {
    const filler = 'This is an ordinary sentence about nothing in particular. '.repeat(8);
    const bc =
      'Still others have held that the Pentateuch did not attain full canonicity until the fourth century B. C. and the prophetic books not until about 200 B. C. ';
    const adStart =
      'There has been greater agreement as to the probability that the third portion of the Hebrew Bible, the Writings, ';
    const adEnd =
      'did not attain to full canonicity prior to the end of the first century A. D., though it is not clear whether this occurred at the rabbinic Council of Jamnia (A. D. 90).';

    expect(splitTextIntoSentenceChunks(filler + bc + adStart + adEnd, 600, 250)).toEqual([
      filler,
      bc + adStart,
      adEnd,
    ]);
  });

  it('keeps a year with the initials before it', () => {
    const filler = 'The quick brown fox jumps over the lazy dog. '.repeat(11);
    const date =
      'In A. D. 79 Vesuvius buried Pompeii and Herculaneum under ash and pumice, and the towns lay hidden until the eighteenth century.';

    expect(splitTextIntoSentenceChunks(filler + date, 600, 250)).toEqual([filler, date]);
  });

  it('still ends a sentence at an initial followed by a capitalized word', () => {
    expect(splitTextIntoSentenceChunks('It was 200 B. C. Then it ended.', 20, 250)).toEqual([
      'It was 200 B. C. ',
      'Then it ended.',
    ]);
  });
});
