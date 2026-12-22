/**
 * Strip secret query parameters from URLs before they are logged.
 *
 * Meta's webhook verification sends the verify token in the query string
 * (`hub.verify_token`), and request loggers record the full URL by default.
 */
const SECRET_QUERY_PARAMS = ['hub.verify_token', 'token', 'access_token'];

export function redactUrl(url: string | undefined): string | undefined {
  if (!url?.includes('?')) return url;
  const [path, query] = url.split('?', 2) as [string, string];
  const parts = query.split('&').map((pair) => {
    const key = decodeURIComponentSafe(pair.split('=', 1)[0]!);
    return SECRET_QUERY_PARAMS.includes(key) ? `${pair.split('=', 1)[0]}=[REDACTED]` : pair;
  });
  return `${path}?${parts.join('&')}`;
}

export function redactQuery<T>(query: T): T {
  if (!query || typeof query !== 'object') return query;
  const copy = { ...(query as Record<string, unknown>) };
  for (const key of SECRET_QUERY_PARAMS) {
    if (key in copy) copy[key] = '[REDACTED]';
  }
  return copy as T;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
