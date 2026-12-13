/**
 * Fetches JSON for DNS, RDAP, and IANA service discovery with shared transport safeguards.
 * Callers choose the endpoint and validate successful JSON against their own schemas.
 *
 * Transport rules:
 * - Refuse redirects so a service cannot choose another destination for the lookup.
 * - Stop reading after 512 KiB to bound retained response data.
 * - Return fixed failure reasons so server error bodies and runtime exceptions do not enter evidence.
 *
 * These limits and failure rules are project choices.
 * The freshUntil function below applies HTTP freshness rules to bootstrap response reuse.
 */
const maxResponseBytes = 512 * 1024;

// Lookups can be switched off per kind, so a user can turn off registration lookups but keep DNS.
// osv-scanner splits its offline switches by kind of network use in the same way.
// https://github.com/google/osv-scanner/blob/f0e28d3623dc9e451003c424dde7ac03430a1147/cmd/osv-scanner/internal/helper/getters.go#L34-L49
export type LookupPermission = { dns: boolean; rdap: boolean; ipRdap: boolean };

export type RequestFailure =
  | { kind: 'http_error'; status: number }
  | {
    kind: 'unavailable';
    reason: 'permission_denied' | 'request_failed' | 'name_resolution' | 'connection_reset' | 'cancelled' | 'timeout' | 'invalid_response' | 'response_too_large' | 'redirected';
  };

export function cancelled(signal: AbortSignal): RequestFailure {
  if (signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError') {
    return { kind: 'unavailable', reason: 'timeout' };
  }

  return { kind: 'unavailable', reason: 'cancelled' };
}

/**
 * requestJson sends one GET and returns parsed JSON or a failure reason without retrying.
 * Denied permission returns permission_denied before fetch.
 * Network, HTTP, cancellation, size-limit, and JSON errors return failures without throwing.
 * The caller supplies an abort signal to cancel the request or impose a deadline.
 * A successful body still needs validation against the lookup's schema. freshUntil gives
 * the reuse deadline in epoch milliseconds. Zero or a past time means it cannot be reused.
 */
export async function requestJson({ url, signal, accept, lookupKind, network }: {
  url: string;
  signal: AbortSignal;
  accept: string;
  lookupKind: keyof LookupPermission;
  network: LookupPermission;
}): Promise<{ kind: 'received'; body: unknown; retrievedAt: string; freshUntil: number } | RequestFailure> {
  // Refuse a switched-off lookup even if the planner forgot to skip it.
  // It gets its own result instead of a network error, so the missed skip shows up and is never retried.
  // pytest-socket gives blocked network use its own named error in the same way.
  // https://github.com/miketheman/pytest-socket/blob/50a806914e2fa0d21b7574f13c2ba88a1141c5e9/src/pytest_socket/__init__.py#L22-L56
  if (!network[lookupKind]) return { kind: 'unavailable', reason: 'permission_denied' };

  try {
    signal.throwIfAborted();
    const startedAt = Date.now();
    const response = await fetch(url, {
      headers: { accept },
      credentials: 'omit',
      redirect: 'manual',
      signal,
    });
    const receivedAt = Date.now();

    if (!response.ok) {
      await response.body?.cancel();

      if (response.status >= 300 && response.status < 400) {
        return { kind: 'unavailable', reason: 'redirected' };
      }
      return { kind: 'http_error', status: response.status };
    }
    if (!response.body) return { kind: 'unavailable', reason: 'invalid_response' };

    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';

    // Exiting iteration cancels the body, including when the byte limit is exceeded.
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > maxResponseBytes) return { kind: 'unavailable', reason: 'response_too_large' };
      text += decoder.decode(chunk, { stream: true });
    }

    text += decoder.decode();
    let expiry = 0;
    if (response.status === 200) expiry = freshUntil(response.headers, startedAt, receivedAt);

    try {
      return { kind: 'received', body: JSON.parse(text), retrievedAt: new Date(receivedAt).toISOString(),
        freshUntil: expiry };
    } catch {
      return { kind: 'unavailable', reason: 'invalid_response' };
    }
  } catch (error) {
    if (signal.aborted) return cancelled(signal);

    const causes: unknown[] = [error];
    if (error instanceof Error) causes.push(error.cause);

    for (const cause of causes) {
      if (!cause || typeof cause !== 'object' || !('code' in cause)) continue;

      if (cause.code === 'ENOTFOUND' || cause.code === 'EAI_AGAIN') {
        return { kind: 'unavailable', reason: 'name_resolution' };
      }
      if (cause.code === 'ECONNRESET') return { kind: 'unavailable', reason: 'connection_reset' };
    }

    // Never forward server bodies, fetch exceptions, or ambient runtime details to the model.
    return { kind: 'unavailable', reason: 'request_failed' };
  }
}

// freshUntil uses the private-cache freshness and age rules from RFC 9111 sections 4.2.1 and 4.2.3.
// The bootstrap loader reuses a response only when its headers permit it. Unknown directives or
// malformed freshness values disable reuse, but the lookup can still use the received JSON.
// Only variations in Accept and Accept-Encoding are supported because those request headers are fixed.
// https://www.rfc-editor.org/rfc/rfc9111.html#section-4.2
function freshUntil(headers: Headers, startedAt: number, receivedAt: number): number {
  if (headers.has('pragma')) return 0;
  if (headers.get('vary')?.split(',').some((name) => !['accept', 'accept-encoding'].includes(name.trim().toLowerCase()))) return 0;
  const directives = new Map<string, string | undefined>();

  for (const field of (headers.get('cache-control') ?? '').split(',')) {
    if (!field.trim()) continue;
    const match = /^\s*([a-z-]+)(?:\s*=\s*(\d+|"\d+"))?\s*$/i.exec(field);
    if (!match) return 0;
    const name = match[1].toLowerCase();
    if (directives.has(name) || !['max-age', 'public', 'private', 'must-revalidate', 'no-transform'].includes(name)) return 0;
    if (name !== 'max-age' && match[2] !== undefined) return 0;
    directives.set(name, match[2]?.replaceAll('"', ''));
  }

  const date = Date.parse(headers.get('date') ?? '');
  const age = headers.get('age') ?? '0';
  if (!Number.isFinite(date) || !/^\d+$/.test(age) || !Number.isSafeInteger(Number(age))) return 0;
  let lifetime: number;

  if (directives.has('max-age')) {
    const seconds = Number(directives.get('max-age'));
    if (!Number.isSafeInteger(seconds)) return 0;
    lifetime = seconds * 1000;
  } else {
    lifetime = Date.parse(headers.get('expires') ?? '') - date;
  }
  if (!Number.isSafeInteger(lifetime) || lifetime <= 0) return 0;
  const currentAge = Math.max(0, receivedAt - date, Number(age) * 1000 + receivedAt - startedAt);

  return receivedAt + lifetime - currentAge;
}
