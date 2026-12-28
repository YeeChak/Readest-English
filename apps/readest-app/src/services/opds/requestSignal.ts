// Native HTTP holds the request and body cancellation handlers on its signal.
// Detach them from the subscription after each page or HEAD request, so a
// late cancellation only affects requests that are still running.
export async function withCatalogRequest<T>(
  parent: AbortSignal | undefined,
  request: (signal?: AbortSignal) => Promise<T>,
): Promise<T> {
  if (!parent) return request();
  parent.throwIfAborted();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  parent.addEventListener('abort', cancel, { once: true });
  try {
    const result = await request(controller.signal);
    parent.throwIfAborted();
    return result;
  } finally {
    parent.removeEventListener('abort', cancel);
  }
}
