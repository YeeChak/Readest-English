export type AIThinkingLevel = 'default' | 'off' | 'minimal' | 'low' | 'medium' | 'high';

export function resolveThinkingLevel(
  profileThinking?: AIThinkingLevel,
  routeThinking?: AIThinkingLevel,
): AIThinkingLevel {
  return routeThinking ?? profileThinking ?? 'default';
}

export interface AIOAuthCredentials {
  provider: 'openai-chatgpt';
  /** Dynamically issued client_id (oaiapp_...) saved after initial sign-in. */
  clientId?: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string;
  accountEmail?: string;
  accountName?: string;
  planUsageGranted?: boolean;
}

export interface AIProviderProfile {
  id: string;
  name: string;
  kind: 'openai-compatible' | 'openai-responses' | 'anthropic' | 'gemini' | 'ollama';
  oauth?: AIOAuthCredentials;
  baseUrl: string;
  apiKey: string;
  customHeaders?: Record<string, string>;
  defaultModel: string;
  availableModels?: string[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinking?: AIThinkingLevel;
  timeoutMs?: number;
  enabled: boolean;
  localOnly?: boolean;
  updatedAt: number;
}
export type AITaskType =
  | 'lookup'
  | 'translate_selection'
  | 'bilingual_inline'
  | 'grammar_analysis'
  | 'full_text_translate'
  | 'chat_rag';
export interface AITaskRoute {
  /** Omit to inherit each provider's setting. 'default' delegates to the model. */
  thinking?: AIThinkingLevel;
  primaryProfileId: string;
  primaryModel?: string;
  fallbackChain: Array<{ profileId: string; model?: string }>;
  promptTemplateId?: string;
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
}
export interface AIPromptTemplate {
  id: string;
  name: string;
  task: AITaskType;
  system: string;
  user: string;
}
export type Priority = 'interactive' | 'viewport' | 'prefetch';
export interface ReadingContext {
  surroundingContext?: string;
  sourceLang?: string;
  targetLang: string;
  bookTitle?: string;
  bookAuthor?: string;
  proficiencyLevel?: string;
  signal?: AbortSignal;
  priority?: Priority;
  stream?: boolean;
}
export interface AIRequest extends ReadingContext {
  /** Explicit selection for a single analysis. Never persisted to a task route. */
  analysisChoice?: { profileId: string; model: string; thinking?: AIThinkingLevel };
  task: AITaskType;
  text: string;
  bypassCache?: boolean;
  mode?: string;
  /** The context dictionary accepts additional response formats beyond wordSchema. */
  validateDictionaryEntry?: (output: string) => void;
}
export interface AIResult {
  result: string;
  providerId: string;
  model: string;
  cached: boolean;
  usedFallback: boolean;
  latencyMs: number;
}
export type AIStreamChunk =
  | { done: false; text: string; reasoning?: string }
  | ({ done: true; text: ''; reasoning?: '' } & AIResult);
export interface SentenceAnalysisResult {
  naturalTranslation: string;
  literalStructure: { subject: string; verb: string; object: string; coreMeaning: string };
  clauses: Array<{ text: string; role: string; functionNote: string; parentIndex?: number }>;
  grammarPoints: Array<{ pattern: string; explanation: string; example: string }>;
  idiomsAndCollocations: Array<{
    phrase: string;
    meaning: string;
    register: string;
    usageNote: string;
  }>;
  keyVocabulary: Array<{
    word: string;
    lemma: string;
    pos: string;
    contextualMeaning: string;
    cefr?: string;
  }>;
}
export interface WordExplanationResult {
  contextualMeaning: string;
  ipa: string;
  pos: string;
  literalMeaning: string;
  nuance: string;
  collocation: string;
  examples: string[];
}
