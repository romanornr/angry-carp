/**
 * Runs email checks before a person or model interprets the results.
 * Earlier versions let the model choose checks and could omit relevant evidence.
 * The standalone CLI and Flue now call this same sequence.
 *
 * Steps:
 * 1. Parse the message and record hosts with their roles and source locations.
 * 2. Select comparison references and plan DNS and domain RDAP lookups before sending requests.
 * 3. Run the lookups, then use eligible addresses from DNS answers for additional IP RDAP lookups.
 * 4. Derive findings and decide whether concerns or incomplete checks require assessment.
 *
 * Design choices:
 * - Planning before dispatch keeps target selection independent of response timing.
 * - Reserved sender capacity prevents a body full of links from taking every lookup slot.
 * - Skipped, failed, and retried checks remain in the result so missing work is visible.
 *
 * See docs/adr/0011-analyze-email-before-assessment.md for the move away from model-chosen checks.
 * See docs/adr/0013-route-assessment-by-concerns-and-coverage.md for routing and recovery rules.
 */
import { BlockList } from 'node:net';
import * as v from 'valibot';
import { parseMessage, MAX_MESSAGE_BYTES, type ParsedMessage } from './parse-message.ts';
import { observeMessage, classifyHost, normalizeDnsName, prioritizeHosts, type CoverageGap, type HostObservation } from './observations.ts';
import { brandQuerySchema, type BrandDirectory } from '../brands/brand-directory.ts';
import { compareDomains, domainComparisonSchema } from '../lookalikes/compare-domains.ts';
import type { LookupPermission } from '../lookups/request-json.ts';
import { lookupDns, dnsQuerySchema } from '../lookups/dns.ts';
import { lookupRdap, domainSchema, createRdapBootstrap } from '../lookups/rdap.ts';
import { lookupIpRdap, ipAddressSchema } from '../lookups/ip-rdap.ts';
import { deriveFindings } from './findings.ts';
import { sourceNotesSchema, type SourceNote } from './source-notes.ts';
import { routeAnalysis } from './routing.ts';
import { projectMqlEvidence, type MessageDirection } from '../mql/evidence.ts';
import type { MqlEvaluation, MqlEvaluator } from '../mql/protocol.ts';

export { MAX_MESSAGE_BYTES } from './parse-message.ts';
export type { LookupPermission } from '../lookups/request-json.ts';
export { sourceNotesSchema } from './source-notes.ts';

const DNS_LIMIT = 12;
const DOMAIN_LIMIT = 3;
const IP_LIMIT = 3;
const COMPARISON_LIMIT = 32;
const DIRECTORY_LIMIT = 24;
const DEADLINE_MS = 45_000;

type Skipped = { kind: 'skipped'; reason: 'budget' | 'offline' | 'cancelled' | 'missing_comparison_message' };
type DnsQuery = v.InferOutput<typeof dnsQuerySchema>;

type Check = AnalysisEvidence['dns' | 'rdap' | 'ipRdap'][number];
type LookupResult = Check['result'];

export type AnalysisEvidence = {
  message: ParsedMessage;
  observations: ReturnType<typeof observeMessage>;
  dns: { id: string; query: DnsQuery; sourceIds: string[]; result: Awaited<ReturnType<typeof lookupDns>> | Skipped }[];
  rdap: { id: string; domain: v.InferOutput<typeof domainSchema>; sourceIds: string[]; result: Awaited<ReturnType<typeof lookupRdap>> | Skipped }[];
  ipRdap: { id: string; address: v.InferOutput<typeof ipAddressSchema>; sourceIds: string[]; result: Awaited<ReturnType<typeof lookupIpRdap>> | Skipped }[];
  directory: { id: string; sourceIds: string[]; result: ReturnType<BrandDirectory['lookup']> }[];
  comparisons: { id: string; sourceIds: string[]; referenceSource: 'operator' | 'directory_candidate' | 'message_image'; result: ReturnType<typeof compareDomains> }[];
  coverage: CoverageGap[];
  sourceNotes: SourceNote[];
  retries: { checkId: string; previousResult: LookupResult; retryResult: LookupResult }[];
};

/** Analyzes supplied bytes using DNS and RDAP lookups without fetching message URLs or calling a model. */
export async function analyzeEmail(bytes: Uint8Array, options: {
  directory: BrandDirectory;
  network: LookupPermission;
  referenceDomains?: string[];
  sourceNotes?: unknown;
  signal?: AbortSignal;
  mql?: { evaluate: MqlEvaluator; direction: MessageDirection };
}) {
  const network = { ...options.network };
  let signal = AbortSignal.timeout(DEADLINE_MS);
  if (options.signal) signal = AbortSignal.any([signal, options.signal]);
  const parsed = await parseMessage(bytes, signal);
  let sha256: string | null = null;

  if (bytes.byteLength <= MAX_MESSAGE_BYTES) {
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
    sha256 = Buffer.from(digest).toString('hex');
  }

  const source = { byteLength: bytes.byteLength, sha256, acquisition: 'caller_supplied_bytes' };
  const notes = v.safeParse(sourceNotesSchema, options.sourceNotes ?? []);
  if (!notes.success) return { kind: 'input_failure', reason: 'invalid_source_notes', source, lookupPermission: network } as const;
  if (parsed.kind === 'input_failure') return { ...parsed, source, lookupPermission: network };
  const observations = observeMessage(parsed.message);
  const evidence: AnalysisEvidence = { message: parsed.message, observations,
    dns: [], rdap: [], ipRdap: [], directory: [], comparisons: [], coverage: [...observations.gaps],
    retries: [], sourceNotes: notes.output.map((note, index) => ({ ...note, id: `note${index}`,
      acquisition: 'caller_supplied_note', verification: 'not_performed' })) };
  const dns = new Map<string, AnalysisEvidence['dns'][number]>();
  const registrations = new Map<string, AnalysisEvidence['rdap'][number]>();
  const ips = new Map<string, AnalysisEvidence['ipRdap'][number]>();
  const directoryQueries = new Map<string, { query: v.InferOutput<typeof brandQuerySchema>; sourceIds: string[] }>();

  function gap(sourceId: string, reason: string) {
    evidence.coverage.push({ sourceId, reason });
  }

  function addDns(name: string, type: DnsQuery['type'], sourceId: string) {
    const query = v.safeParse(dnsQuerySchema, { name, type });
    if (!query.success) return gap(sourceId, 'invalid_dns_target');
    addTarget(dns, `${query.output.name}/${type}`, { id: `dns${dns.size}`, query: query.output, sourceIds: [sourceId], result: planned(network.dns) });
  }

  function addIp(address: v.InferOutput<typeof ipAddressSchema>, sourceId: string) {
    if (!eligibleIp(address)) return gap(sourceId, 'non_public_ip_not_queried');
    addTarget(ips, address, { id: `ip${ips.size}`, address, sourceIds: [sourceId], result: planned(network.ipRdap) });
  }

  function addDirectory(kind: 'name' | 'hostname', value: string, sourceId: string) {
    const query = v.safeParse(brandQuerySchema, { kind, value });
    if (!query.success) return gap(sourceId, 'invalid_directory_query');
    addTarget(directoryQueries, `${kind}/${query.output.value}`, { query: query.output, sourceIds: [sourceId] });
  }

  // Choose targets before requests start so completion order cannot change the selection.
  const hosts = prioritizeHosts(observations.hosts);
  const importantHosts = hosts.filter(host => host.context === 'unmarked' && host.role !== 'image');

  hosts.forEach(({ id, context, host, role }) => {
    if (context !== 'unmarked') return gap(id, `${context}_not_queried`);
    const target = classifyHost(host);
    if (target.kind === 'ip_literal') return addIp(target.address, id);
    if (target.kind !== 'dns') return gap(id, target.kind);
    const { registration } = target;
    addTarget(registrations, registration, { id: `rdap${registrations.size}`, domain: registration, sourceIds: [id], result: planned(network.rdap) });
    addDirectory('hostname', target.host, id);

    if (role === 'action' || role === 'text-reference' || role === 'image') {
      addDns(target.host, 'A', id);
      addDns(target.host, 'AAAA', id);
      addDns(registration, 'NS', id);
    } else {
      addDns(target.host, 'MX', id);
      addDns(target.host, 'TXT', id);
    }
  });

  // A name from the message selects directory candidates without verifying the sender.
  for (const name of observations.names) {
    if (name.context === 'unmarked') addDirectory('name', name.value, name.sourceId);
  }

  for (const { query, sourceIds } of directoryQueries.values()) {
    if (evidence.directory.length >= DIRECTORY_LIMIT) gap(sourceIds[0], 'directory_query_budget');
    else evidence.directory.push({ id: `brand${evidence.directory.length}`, sourceIds, result: options.directory.lookup(query) });
  }

  const operator = options.referenceDomains ?? [];
  if (operator.length > 16) gap('operator', 'reference_limit');
  const references = [
    ...Array.from(operator.slice(0, 16), (domain, i) => ({ domain, source: 'operator' as const, sourceId: `operator${i}` })),
    ...evidence.directory.flatMap(({ id, result }) => result.matches.map(({ domain }) => ({ domain, source: 'directory_candidate' as const, sourceId: id }))),
    ...hosts.filter(host => host.role === 'image' && host.context === 'unmarked')
      .map(({ host, id }) => ({ domain: host, source: 'message_image' as const, sourceId: id })),
  ];
  if (!references.length) gap('message', 'no_comparison_reference');
  const compared = new Set<string>();

  comparisons: for (const observed of importantHosts) {
    for (const reference of references) {
      const key = `${observed.host}/${reference.domain}/${reference.source}`;
      if (compared.has(key)) continue;

      if (compared.size >= COMPARISON_LIMIT) {
        gap('message', 'comparison_budget');
        break comparisons;
      }
      compared.add(key);
      const input = v.safeParse(domainComparisonSchema, { observedDomain: observed.host, referenceDomain: reference.domain });
      if (!input.success) gap(observed.id, 'unsupported_comparison_input');
      else evidence.comparisons.push({ id: `comparison${evidence.comparisons.length}`, sourceIds: [observed.id, reference.sourceId],
        referenceSource: reference.source, result: compareDomains(input.output) });
    }
  }

  evidence.dns = [...dns.values()];
  evidence.rdap = [...registrations.values()];
  const importantIds = new Set(importantHosts.map(host => host.id));
  const important = (check: Check) => check.sourceIds.some(id => importantIds.has(id));
  const rdapOptions = { signal, network, bootstrap: createRdapBootstrap(signal, network) };

  if (network.dns) {
    const mail = importantHosts.filter(host => host.role === 'mail-from' || host.role === 'return-path');
    const initial = firstBatch(evidence.dns, DNS_LIMIT, { hosts: mail, count: 4 });
    const importantDns = evidence.dns.filter(important);

    for (const check of importantDns) importantIds.add(check.id);

    evidence.retries.push(...await runWithRecovery(importantDns, initial, signal, check => lookupDns(check.query, { signal, network })));
  }

  if (network.rdap) {
    const from = importantHosts.filter(host => host.role === 'from');
    const initial = firstBatch(evidence.rdap, DOMAIN_LIMIT, { hosts: from, count: 1 });
    evidence.retries.push(...await runWithRecovery(evidence.rdap.filter(important), initial, signal, check => lookupRdap(check.domain, rdapOptions)));
  }

  for (const check of evidence.dns) {
    if (check.result.kind !== 'answered') continue;
    const { answers } = check.result;
    const owners = new Set<string>([check.query.name]);
    const aliases = Map.groupBy(answers.filter(answer => answer.type === 'CNAME'), answer => normalizeDnsName(answer.name));

    // Set iteration visits each newly added owner once, even when aliases are out of order or cyclic.
    for (const owner of owners) {
      for (const alias of aliases.get(owner) ?? []) owners.add(normalizeDnsName(alias.data));
    }

    for (const answer of answers) {
      if (answer.type !== 'A' && answer.type !== 'AAAA') continue;
      if (!owners.has(normalizeDnsName(answer.name))) continue;
      const address = v.safeParse(ipAddressSchema, answer.data);
      if (address.success) addIp(address.output, check.id);
    }
  }

  evidence.ipRdap = [...ips.values()];

  if (network.ipRdap) {
    const initial = evidence.ipRdap.slice(0, IP_LIMIT);
    evidence.retries.push(...await runWithRecovery(evidence.ipRdap.filter(important), initial, signal, check => lookupIpRdap(check.address, rdapOptions)));
  }

  let mqlEvaluation: MqlEvaluation = { kind: 'not_requested' };

  if (options.mql) {
    const input = projectMqlEvidence({ message: parsed.message, observations, direction: options.mql.direction });

    try { mqlEvaluation = await options.mql.evaluate(input, signal); }
    catch {
      let reason: 'cancelled' | 'process_failure' = 'process_failure';
      if (signal.aborted) reason = 'cancelled';
      mqlEvaluation = { kind: 'unavailable', reason };
    }
  }

  const derived = deriveFindings(evidence, hosts);

  return { kind: 'analyzed', version: 2, source, lookupPermission: network, ...evidence, ...derived, mqlEvaluation, routing: routeAnalysis(evidence, derived.findings),
    textReuse: { kind: 'skipped', reason: 'missing_comparison_message' } satisfies Skipped,
    limits: { dns: DNS_LIMIT, domainRdap: DOMAIN_LIMIT, ipRdap: IP_LIMIT,
      attemptsPerCheck: 2, httpRequests: 2 * (DNS_LIMIT + 2 * (DOMAIN_LIMIT + IP_LIMIT)), deadlineMs: DEADLINE_MS },
  } as const;
}

export type EmailAnalysis = Awaited<ReturnType<typeof analyzeEmail>>;

// Offline checks remain visible but never consume a request or recovery slot.
function planned(allowed: boolean): Skipped {
  return { kind: 'skipped', reason: allowed ? 'budget' : 'offline' };
}

// The first occurrence fixes the ID and position.
// Later occurrences supply additional evidence.
function addTarget<T extends { sourceIds: string[] }>(targets: Map<string, T>, key: string, target: T) {
  const previous = targets.get(key);
  if (previous) previous.sourceIds.push(...target.sourceIds);
  else targets.set(key, target);
}

// Start with the reserved mail checks in plan order, then fill unused capacity without repeating them.
function firstBatch<T extends Check>(checks: T[], limit: number, reserve: { hosts: HostObservation[]; count: number }) {
  const ids = new Set(reserve.hosts.map(host => host.id));
  const reserved = checks.filter(check => check.sourceIds.some(id => ids.has(id))).slice(0, reserve.count);

  return [...new Set([...reserved, ...checks])].slice(0, limit);
}

/** Recovery allows as many requests as the initial batch, with at most two attempts per check. */
async function runWithRecovery<T extends Check>(
  plan: T[], initial: T[], signal: AbortSignal, lookup: (check: T) => Promise<T['result']>,
) {
  async function run(check: T) {
    if (signal.aborted) check.result = { kind: 'skipped', reason: 'cancelled' };
    else check.result = await lookup(check);
  }

  await runBounded(initial, run);
  const pending = plan.filter(({ result }) => needsRecovery(result));
  const retries: AnalysisEvidence['retries'] = [];
  let remaining = initial.length;

  while (remaining > 0 && pending.length > 0 && !signal.aborted) {
    const batch = pending.splice(0, remaining);
    remaining -= batch.length;
    const previous = batch.map(({ id, result }) => ({ checkId: id, previousResult: result }));
    await runBounded(batch, run);

    for (const [index, check] of batch.entries()) {
      const attempt = { ...previous[index], retryResult: check.result };

      // Preserve partial DNS observations if the retry fails or supplies less evidence. Keep both attempts.
      if (attempt.previousResult.kind === 'answered' && (check.result.kind !== 'answered'
        || check.result.rcode !== 'NOERROR' || check.result.answers.length < attempt.previousResult.answers.length)) {
        check.result = attempt.previousResult;
      }
      retries.push(attempt);

      // A budget-skipped check has not had its first request yet. A failed retry never gets a third attempt.
      // GET recovery follows RFC 9110 section 9.2.2: https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2
      if (attempt.previousResult.kind === 'skipped' && needsRecovery(check.result)) pending.push(check);
    }
  }

  return retries;
}

function needsRecovery(result: LookupResult): boolean {
  switch (result.kind) {
    case 'skipped': return result.reason === 'budget';
    case 'http_error': return result.status >= 500;
    case 'unavailable': return result.reason === 'request_failed' || result.reason === 'name_resolution'
      || result.reason === 'connection_reset' || result.reason === 'timeout';
    case 'answered': return result.rcode === 'SERVFAIL' || result.truncated;
    case 'found': case 'not_found': case 'no_service': return false;
    default: { const unhandled: never = result; return unhandled; }
  }
}

async function runBounded<T>(items: T[], run: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    while (next < items.length) await run(items[next++]);
  }));
}

// Exclude these special-purpose addresses from outbound lookups without claiming all others are reachable.
// IANA special-purpose registries: https://www.iana.org/assignments/iana-ipv4-special-registry/
const excluded = new BlockList();

for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] satisfies [string, number][]) excluded.addSubnet(network, prefix, 'ipv4');

excluded.addSubnet('2001:db8::', 32, 'ipv6');
excluded.addSubnet('2002::', 16, 'ipv6');

function eligibleIp(address: string) {
  if (address.includes(':')) return /^[23][0-9a-f]{3}:/.test(address) && !excluded.check(address, 'ipv6');
  return !excluded.check(address, 'ipv4');
}
