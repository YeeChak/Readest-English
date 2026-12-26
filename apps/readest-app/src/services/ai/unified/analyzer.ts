import { useAIUnifiedStore } from '@/store/aiUnifiedStore';
import { defaultRouter } from './router';
import { jsonBody, normalizeClauseParents, sentenceSchema, wordSchema } from './structured';
import type {
  AIRequest,
  AIResult,
  ReadingContext,
  SentenceAnalysisResult,
  WordExplanationResult,
} from './types';

type ReasoningHandler = (delta: string, full: string) => void;
export interface TranslationInput extends ReadingContext {
  onReasoning?: ReasoningHandler;
  text: string;
  mode: 'word' | 'phrase' | 'sentence' | 'paragraph' | 'full';
  onChunk?: (text: string) => void;
  onResult?: (result: AIResult) => void;
}
export function translationRequest(input: TranslationInput): AIRequest {
  return {
    ...input,
    task:
      input.mode === 'full'
        ? 'full_text_translate'
        : input.mode === 'paragraph'
          ? 'bilingual_inline'
          : 'translate_selection',
  };
}
type TokenHandler = (delta: string, full: string) => void | Promise<void>;
export async function runTask({
  onToken,
  onReasoning,
  ...request
}: AIRequest & { onToken?: TokenHandler; onReasoning?: ReasoningHandler }): Promise<AIResult> {
  if (
    !(
      request.stream ??
      useAIUnifiedStore.getState().routes[request.task]?.stream ??
      !!(onToken || onReasoning)
    )
  )
    return defaultRouter.complete(request);
  let full = '';
  let fullReasoning = '';
  for await (const chunk of defaultRouter.stream(request)) {
    if (chunk.done) return chunk;
    if (chunk.reasoning && onReasoning) {
      fullReasoning += chunk.reasoning;
      onReasoning(chunk.reasoning, fullReasoning);
    }
    if (!chunk.text) continue;
    full += chunk.text;
    await onToken?.(chunk.text, full);
  }
  throw new Error('Incomplete AI stream');
}
async function read(
  request: AIRequest & { onReasoning?: ReasoningHandler },
  onToken?: TokenHandler,
  onResult?: (result: AIResult) => void,
) {
  const response = await runTask({ ...request, onToken });
  onResult?.(response);
  return response.result;
}
export function translateWithContext(input: TranslationInput) {
  return read(
    { ...translationRequest(input), onReasoning: input.onReasoning },
    input.onChunk,
    input.onResult,
  );
}
export async function parsePartialJSON<T = SentenceAnalysisResult>(raw: string) {
  const body = jsonBody(raw);
  // Cached answers arrive in one chunk. Avoid loading the streaming parser for complete JSON.
  if (body.startsWith('{') && body.endsWith('}')) {
    try {
      return JSON.parse(body) as Partial<T>;
    } catch {
      // A nested object can close while the outer object is still incomplete.
    }
  }
  // A preview is optional. The final response is parsed and validated independently.
  const sdk = await import('ai').catch(() => undefined);
  if (!sdk) return undefined;
  const { value } = await sdk.parsePartialJson(body);
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Partial<T>;
  return undefined;
}
function progressive<T>(callback?: (value: Partial<T>) => void) {
  if (!callback) return undefined;
  return async (_delta: string, full: string) => {
    const value = await parsePartialJSON<T>(full);
    if (value) callback(value);
  };
}
export async function analyzeComplexSentence(
  input: ReadingContext & {
    analysisChoice?: AIRequest['analysisChoice'];
    sentence: string;
    bypassCache?: boolean;
    onReasoning?: ReasoningHandler;
    onResult?: (result: AIResult) => void;
    onPartial?: (value: Partial<SentenceAnalysisResult>) => void;
  },
): Promise<SentenceAnalysisResult> {
  const raw = await read(
    { ...input, text: input.sentence, task: 'grammar_analysis' },
    input.onPartial &&
      progressive<SentenceAnalysisResult>((value) => {
        if (Array.isArray(value.clauses)) value.clauses = normalizeClauseParents(value.clauses);
        input.onPartial?.(value);
      }),
    input.onResult,
  );
  return sentenceSchema.parse(JSON.parse(jsonBody(raw)));
}
export async function explainWordInContext(
  input: ReadingContext & {
    word: string;
    sentence: string;
    onReasoning?: ReasoningHandler;
    onPartial?: (value: Partial<WordExplanationResult>) => void;
  },
): Promise<WordExplanationResult> {
  const raw = await read(
    { ...input, text: input.word, surroundingContext: input.sentence, task: 'lookup' },
    progressive(input.onPartial),
  );
  return wordSchema.parse(JSON.parse(jsonBody(raw)));
}
