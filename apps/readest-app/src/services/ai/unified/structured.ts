import { z } from 'zod';
// Some models use -1 or the root's own index for "no parent". Zero is
// still a valid link from a dependent clause to the first clause.
export const normalizeClauseParents = <T extends { parentIndex?: number }>(clauses: T[]) =>
  clauses.map((clause, index) =>
    clause?.parentIndex === -1 || clause?.parentIndex === index
      ? { ...clause, parentIndex: undefined }
      : clause,
  );
const text = z.string();
const safeText = z
  .string()
  .nullish()
  .transform((v) => v ?? '');
export const sentenceSchema = z.object({
  naturalTranslation: safeText,
  literalStructure: z.object({
    subject: safeText,
    verb: safeText,
    object: safeText,
    coreMeaning: safeText,
  }),
  clauses: z
    .array(
      z.object({
        text: z.string(),
        role: safeText,
        functionNote: safeText,
        parentIndex: z
          .number()
          .int()
          .min(-1)
          .nullish()
          .transform((v) => v ?? undefined),
      }),
    )
    .transform(normalizeClauseParents),
  grammarPoints: z
    .array(z.object({ pattern: safeText, explanation: safeText, example: safeText }))
    .default([]),
  idiomsAndCollocations: z
    .array(
      z.object({ phrase: safeText, meaning: safeText, register: safeText, usageNote: safeText }),
    )
    .default([]),
  keyVocabulary: z
    .array(
      z.object({
        word: z.string(),
        lemma: safeText,
        pos: safeText,
        contextualMeaning: safeText,
        cefr: z
          .string()
          .nullish()
          .transform((v) => v || undefined),
      }),
    )
    .default([]),
});
export const wordSchema = z.object({
  contextualMeaning: text,
  ipa: text,
  pos: text,
  literalMeaning: text,
  nuance: text,
  collocation: text,
  examples: z.array(z.string()).min(1),
});
export function jsonBody(raw: string) {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
}
