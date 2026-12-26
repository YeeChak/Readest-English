// These are local, actionable messages. Never pass arbitrary provider text
// (which can contain user data) to the translation function.
export class AIRequestError extends Error {}
export const missingPrimary = 'Primary provider missing. Choose a provider in AI Settings.';

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

export class ChatGPTUsageLimitError extends ProviderError {
  constructor(delay: number) {
    super('ChatGPT subscription usage limit reached', 429, delay);
  }
}
