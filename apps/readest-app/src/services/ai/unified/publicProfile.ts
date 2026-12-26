// A query, fragment or URL login can contain credentials. Removing just that
// part could silently point a saved profile at a different service.
export function isPublicEndpoint(value: unknown) {
  if (value === undefined || value === '') return true;
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (
      /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash
    );
  } catch {
    return false;
  }
}
