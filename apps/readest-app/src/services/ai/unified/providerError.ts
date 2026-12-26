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
