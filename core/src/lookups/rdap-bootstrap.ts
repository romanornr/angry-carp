/**
 * Shares IANA service discovery within one analysis and queries the selected RDAP registry.
 * The file format is defined in RFC 9224:
 * https://www.rfc-editor.org/rfc/rfc9224.html#section-3
 *
 * Lifecycle:
 * - Lookups can share a pending download and reuse its result while HTTP freshness permits.
 * - The run's signal cancels the shared request.
 * - Each caller's signal cancels only its wait, because other callers may still need the download.
 * - Failed responses are removed, and expired responses cannot satisfy a later caller.
 *
 * The domain and IP modules identify candidate services and validate registry records.
 * requestJson calculates how long the response can be reused.
 */
import * as v from 'valibot';
import { cancelled, requestJson, type RequestFailure, type LookupPermission } from './request-json.ts';

type Registry = 'dns' | 'ipv4' | 'ipv6';
type BootstrapUrl = `https://data.iana.org/rdap/${Registry}.json`;
type Response = Awaited<ReturnType<typeof requestJson>>;
const accept = 'application/rdap+json, application/json';

/**
 * Creates a loader tied to ownerSignal, which cancels its shared requests.
 * Each read accepts a separate signal that cancels only that caller's wait.
 * Share this loader only within the operation that owns its lookup permission.
 */
export function createRdapBootstrap(ownerSignal: AbortSignal, network: LookupPermission) {
  const entries = new Map<BootstrapUrl, Promise<Response>>();

  function start(url: BootstrapUrl, schema: v.GenericSchema, lookupKind: 'rdap' | 'ipRdap') {
    const signal = AbortSignal.any([ownerSignal, AbortSignal.timeout(15_000)]);
    const pending = requestJson({ url, signal, accept, lookupKind, network }).then((response) => {
      // Validate even if every caller has cancelled its wait.
      // Retain raw JSON so reused responses can pass through the caller's schema transformation.
      if (response.kind === 'received' && !v.is(schema, response.body)) {
        return { kind: 'unavailable', reason: 'invalid_response' } satisfies RequestFailure;
      }

      return response;
    });
    entries.set(url, pending);

    // Remove failed downloads even if no caller is still waiting for them.
    void pending.then((response) => {
      if (response.kind !== 'received' && entries.get(url) === pending) entries.delete(url);
    });

    return pending;
  }

  return async function read<T extends v.GenericSchema>(url: BootstrapUrl, schema: T, callerSignal: AbortSignal, lookupKind: 'rdap' | 'ipRdap') {
    const signal = AbortSignal.any([ownerSignal, callerSignal]);
    if (signal.aborted) return cancelled(signal);
    let pending = entries.get(url);
    const reused = pending !== undefined;
    pending ??= start(url, schema, lookupKind);
    let response = await waitFor(pending, signal);

    // Sharing a pending download does not override the response's restrictions on reuse.
    if (reused && response.kind === 'received' && response.freshUntil <= Date.now() && !signal.aborted) {
      pending = start(url, schema, lookupKind);
      response = await waitFor(pending, signal);
    }
    if (response.kind !== 'received') return response;
    const parsed = v.safeParse(schema, response.body);
    if ((!parsed.success || response.freshUntil <= Date.now()) && entries.get(url) === pending) entries.delete(url);
    if (!parsed.success) return { kind: 'unavailable', reason: 'invalid_response' } satisfies RequestFailure;
    return { ...response, body: parsed.output };
  };
}

export type RdapOptions = { network: LookupPermission; signal?: AbortSignal; bootstrap?: ReturnType<typeof createRdapBootstrap> };
type Retrieval = { sourceUrl: string; retrievedAt: string };

export type RdapResult<T> = Retrieval & { discovery: Retrieval | null } & (
  | RequestFailure | { kind: 'not_found' } | { kind: 'no_service' } | T
);

function waitFor(pending: Promise<Response>, signal: AbortSignal): Promise<Response> {
  return new Promise((resolve) => {
    const abort = () => resolve(cancelled(signal));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener('abort', abort, { once: true });
    void pending.then((response) => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) resolve(cancelled(signal));
      else resolve(response);
    });
  });
}

export const domainSchema = v.pipe(
  v.string(),
  v.toLowerCase(),
  v.maxLength(253),
  v.regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]+$/),
  v.regex(/\.(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/),
  v.brand('Domain'),
);

function isHttpsService(input: string): boolean {
  const url = URL.parse(input);

  return url !== null && url.protocol === 'https:' && !url.username && !url.password
    && !url.port && !url.search && !url.hash && v.is(domainSchema, url.hostname);
}

export async function requestRdap<T extends v.GenericSchema>(options: RdapOptions, query: {
  registry: Registry;
  target: string;
  schema: T;
  select: (data: v.InferOutput<T>) => string[] | undefined;
}): Promise<RdapResult<{ kind: 'received'; body: unknown }>> {
  let signal = AbortSignal.timeout(15_000);
  if (options.signal) signal = AbortSignal.any([signal, options.signal]);
  const read = options.bootstrap ?? createRdapBootstrap(signal, options.network);
  const bootstrapUrl: BootstrapUrl = `https://data.iana.org/rdap/${query.registry}.json`;
  const lookupKind = query.registry === 'dns' ? 'rdap' : 'ipRdap';
  const bootstrap = await read(bootstrapUrl, query.schema, signal, lookupKind);

  if (bootstrap.kind !== 'received') {
    return { sourceUrl: bootstrapUrl, retrievedAt: new Date().toISOString(), discovery: null, ...bootstrap };
  }

  const discovery = { sourceUrl: bootstrapUrl, retrievedAt: bootstrap.retrievedAt };
  const baseUrl = query.select(bootstrap.body)?.find(isHttpsService);
  if (!baseUrl) return { ...discovery, discovery, kind: 'no_service' };

  const path = lookupKind === 'rdap' ? 'domain' : 'ip';
  const sourceUrl = `${baseUrl.replace(/\/$/, '')}/${path}/${query.target}`;
  const response = await requestJson({ url: sourceUrl, signal, accept, lookupKind, network: options.network });
  const source = { sourceUrl, retrievedAt: new Date().toISOString(), discovery };
  if (response.kind === 'http_error' && response.status === 404) return { ...source, kind: 'not_found' };
  if (response.kind !== 'received') return { ...source, ...response };
  return { ...source, kind: 'received', body: response.body };
}
