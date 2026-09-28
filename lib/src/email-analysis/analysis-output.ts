/**
 * Summarizes recorded email checks for terminals and prepares evidence for model assessment.
 * This replaced free-text explanations after they introduced unsupported factual claims.
 *
 * Steps:
 * 1. Select the analysis fields needed by the model, excluding bodies, raw headers, and extracted URL paths.
 * 2. Give the model evidence records with IDs it can cite alongside its judgment.
 * 3. Validate its selection and render the stored text for each selected ID.
 *
 * Behavior:
 * - Unknown evidence IDs and unexpected free-text fields are rejected.
 * - Reviewed source notes retain their URLs and claims, so the model input can still identify people.
 * - The model can misinterpret evidence, but the displayed records come from the analyzer.
 *
 * See docs/adr/0016-render-recorded-assessment-evidence.md for the design history.
 */
import { summarizeMql } from '../mql/protocol.ts';
import { styleText } from 'node:util';
import wrapAnsi from 'wrap-ansi';
import * as v from 'valibot';
import { domainSchema } from '../lookups/rdap.ts';
import { ipAddressSchema } from '../lookups/ip-rdap.ts';
import type { EmailAnalysis } from './analyze-email.ts';
import { prioritizeHosts } from './observations.ts';

// Like ESLint stylish, choose emphasis from the finding's role before composing its words.
// https://github.com/eslint/eslint/blob/29585ceba7ad35368d1b763bd1e80d899f28842c/lib/cli-engine/formatters/stylish.js#L93-L103
type TerminalLine = string | { text: string; style: Parameters<typeof styleText>[0] };

export type TerminalOptions = { summary?: boolean; width?: number; color?: boolean };

/** Resolves stdout capabilities; explicit color suppression also wins over FORCE_COLOR. */
export function terminalOptions(stream: { isTTY?: boolean; columns?: number }, env: Record<string, string | undefined>): TerminalOptions {
  return { width: stream.isTTY ? stream.columns : 80,
    color: Boolean(stream.isTTY && env.TERM !== 'dumb' && !env.NO_COLOR && !env.NODE_DISABLE_COLORS) };
}

export const assessmentSchema = v.strictObject({
  concern: v.picklist(['high', 'medium', 'low']),
  confidence: v.picklist(['high', 'moderate', 'low']),
  hypothesis: v.picklist(['impersonation', 'credential_theft', 'deceptive_software_delivery', 'payment_fraud', 'other_deception', 'no_specific_deception']),
  evidence: v.pipe(v.array(v.strictObject({
    id: v.pipe(v.string(), v.maxLength(64)),
    role: v.picklist(['supports', 'contrary', 'context']),
  })), v.minLength(1), v.maxLength(8)),
});

/** Lists records the model can cite. Reviewed text is represented by a label, not copied into the records. */
export function assessmentEvidence(result: EmailAnalysis) {
  const evidence = [{ id: 'reviewed_text', text: 'Operator-reviewed email text.' }];
  const switchedOff = offlineDisclosure(result);
  if (switchedOff) evidence.push({ id: 'lookup_permission', text: switchedOff });
  if (result.kind === 'input_failure') return evidence;

  for (const [index, finding] of result.findings.entries()) evidence.push({ id: `finding${index}`, text: finding.text });

  for (const { id, domain, result: lookup } of result.rdap) {
    if (lookup.kind !== 'found') continue;
    evidence.push({ id, text: `Registration record for ${domain}: ${lookup.events.map((event) => `${event.eventAction}: ${event.eventDate}`).join('; ')}. Source: ${lookup.sourceUrl}; retrieved ${lookup.retrievedAt}.` });
  }

  for (const note of result.sourceNotes) evidence.push({ id: note.id,
    text: `Supplied source claim: ${note.claim} Source: ${note.url}; retrieved ${note.retrievedAt}. Applicability to the message date: ${note.messageDateApplicability}. Not independently verified.` });

  if (result.routing.kind === 'assessment_required' && result.routing.gaps.length > 0) {
    const gaps = result.routing.gaps;
    evidence.push({ id: 'coverage', text: `${gaps.length} material coverage gaps. First ${Math.min(gaps.length, 32)}: ` +
      gaps.slice(0, 32).map(({ sourceId, reason }) => `${sourceId}: ${reason}`).join('; ') + '. Missing checks do not establish deception or safety.' });
  }

  return evidence;
}

/** Renders recorded evidence for a validated selection. Unknown IDs and extra fields are rejected. */
export function formatAssessment(value: unknown, evidence: ReturnType<typeof assessmentEvidence>, options: TerminalOptions = {}): string {
  const parsed = v.safeParse(assessmentSchema, value);
  if (!parsed.success) throw new Error('Invalid structured assessment.');
  const assessment = parsed.output;
  const records = new Map(evidence.map((record) => [record.id, record.text]));
  const lines: TerminalLine[] = [{ text: 'AI ASSESSMENT', style: 'bold' }, `Concern: ${assessment.concern}; confidence: ${assessment.confidence}.`,
    `AI hypothesis: ${assessment.hypothesis.replaceAll('_', ' ')}.`, '', { text: 'SELECTED EVIDENCE', style: 'bold' }];

  for (const selection of assessment.evidence) {
    const text = records.get(selection.id);
    if (text === undefined) throw new Error('Assessment selected an unknown evidence record.');
    lines.push(`- ${selection.role} [${selection.id}]: ${text}`);
  }

  lines.push('The AI selected the conclusion and evidence. Refer to the recorded findings and coverage for the complete analysis.');

  return terminalLines(lines, options);
}

/**
 * Selects evidence for phishing assessment without performing I/O.
 * - Excludes bodies, raw headers, and extracted URL paths.
 * - Retains reviewed source notes, including their full URLs and claims.
 * - Leaves disclosure and any separately reviewed text to the caller.
 * Retained hosts and notes can still identify people.
 */
export function analysisForModel(result: EmailAnalysis) {
  if (result.kind === 'input_failure') return { kind: result.kind, reason: result.reason };
  const checks = [...result.dns, ...result.rdap, ...result.ipRdap];
  const skipped = new Map<string, number>();

  for (const { result } of checks) {
    if (result.kind === 'skipped') skipped.set(result.reason, (skipped.get(result.reason) ?? 0) + 1);
  }

  const hosts = prioritizeHosts(result.observations.hosts).filter(({ host }) => v.is(domainSchema, host) || v.is(ipAddressSchema, host));
  const representatives = new Map<string, typeof hosts[number]>();

  for (const host of hosts) if (!representatives.has(host.role)) representatives.set(host.role, host);

  const selectedHosts = new Set(representatives.values());

  for (const host of hosts) {
    if (selectedHosts.size === 64) break;
    selectedHosts.add(host);
  }

  const routing = { ...result.routing, gapsOmitted: 0 };

  if (routing.kind === 'assessment_required') {
    routing.gapsOmitted = Math.max(0, routing.gaps.length - 32);
    routing.gaps = routing.gaps.slice(0, 32);
  }

  return {
    kind: result.kind,
    mqlEvaluation: summarizeMql(result.mqlEvaluation),
    routing,
    authenticationProvenance: result.message.authenticationProvenance,
    verification: result.message.verification,
    findings: result.findings,
    sourceNotes: result.sourceNotes,
    hosts: [...selectedHosts],
    hostsOmitted: { invalid: result.observations.hosts.length - hosts.length, budget: hosts.length - selectedHosts.size },
    comparisons: result.comparisons.map((comparison) => {
      const result = comparison.result;
      if (result.kind !== 'compared') return { id: comparison.id, kind: result.kind, referenceSource: comparison.referenceSource };
      return { id: comparison.id, kind: result.kind, sourceIds: comparison.sourceIds, referenceSource: comparison.referenceSource,
        observed: result.observed.ascii, reference: result.reference.ascii, relationship: result.relationship,
        ...result.relationship === 'different_domain' && { resemblance: result.resemblance },
        confusablesUnicodeVersion: result.confusablesUnicodeVersion };
    }),
    directory: result.directory.map(({ id, result }) => ({ id, source: result.source, matchedBy: result.matchedBy,
      totalMatches: result.totalMatches, truncated: result.truncated,
      matches: result.matches.map(({ name, domain }) => ({ name, domain })) })),
    registrations: result.rdap.filter(({ result }) => result.kind !== 'skipped').map(({ id, domain, result }) => {
      if (result.kind !== 'found') return { id, domain, kind: result.kind };
      return { id, domain, kind: result.kind, events: result.events, sourceUrl: result.sourceUrl, retrievedAt: result.retrievedAt };
    }),
    skippedChecks: [...skipped].map(([reason, count]) => ({ reason, count })),
    retries: result.retries.map(({ checkId, previousResult, retryResult }) => ({ checkId, previousKind: previousResult.kind, retryKind: retryResult.kind })),
    checks: checks.filter(({ result }) => result.kind !== 'skipped').map((check) => {
      const { id, result } = check;
      let reason: string | null = null;
      if ('reason' in result) reason = result.reason;
      let dns: { rcode: string; truncated: boolean; answerCount: number } | null = null;
      if (result.kind === 'answered') dns = { rcode: result.rcode, truncated: result.truncated, answerCount: result.answers.length };
      let query: { name: string; type: string } | null = null;
      if ('query' in check) query = check.query;
      let httpStatus: number | null = null;
      if (result.kind === 'http_error') httpStatus = result.status;
      return { id, sourceIds: check.sourceIds.slice(0, 8), sourceIdsOmitted: Math.max(0, check.sourceIds.length - 8),
        query, kind: result.kind, reason, httpStatus, dns };
    }),
    coverage: result.coverage.slice(0, 64),
    coverageOmitted: Math.max(0, result.coverage.length - 64),
    textReuse: result.textReuse,
  };
}

/** Builds a saved assessment packet. Omits the reviewed-text label because no body is included. */
export function assessmentPacket(result: EmailAnalysis) {
  return { version: assessmentPacketVersion, analysis: analysisForModel(result),
    assessmentEvidence: assessmentEvidence(result).filter(({ id }) => id !== 'reviewed_text') };
}

// Validate only the fields consumed by the renderer. The rest of the analysis stays opaque here.
// Version 1 packets differ in comparison fields, which rendering does not read.
const assessmentPacketVersion = 2;
const savedAssessmentSchema = v.object({
  version: v.picklist([1, assessmentPacketVersion]),
  analysis: v.object({ kind: v.literal('analyzed'), routing: v.object({ kind: v.literal('assessment_required') }) }),
  assessmentEvidence: v.pipe(v.array(v.strictObject({
    id: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
    text: v.pipe(v.string(), v.maxLength(128_000)),
  })), v.check((records) => new Set(records.map(({ id }) => id)).size === records.length)),
});

/** Renders a selection against saved records without authenticating the file or repeating lookups. */
export function formatSavedAssessment(packet: unknown, selection: unknown, options: TerminalOptions = {}): string {
  const parsed = v.safeParse(savedAssessmentSchema, packet);
  if (!parsed.success) throw new Error('Invalid packet or assessment not required.');
  return formatAssessment(selection, parsed.output.assessmentEvidence, options);
}

/** Renders recorded findings without changing their order, evidence IDs, or assessment routing. */
export function formatAnalysis(result: EmailAnalysis, options: TerminalOptions = {}): string {
  if (result.kind === 'input_failure') {
    const reasons: Record<string, string> = { input_limit: 'The file is empty or exceeds the message size limit.',
      cancelled: 'Analysis was cancelled.', malformed_message: 'The message could not be parsed.',
      invalid_source_notes: 'The supplied source notes are invalid.' };
    const lines = ['The message could not be analyzed.', reasons[result.reason] ?? 'Input failure: ' + result.reason];
    const switchedOff = offlineDisclosure(result);
    if (switchedOff) lines.push(switchedOff);
    return terminalLines(lines, options);
  }

  const pattern = result.findings.find(({ kind, code }) => kind === 'concern' && code === 'concealed_google_saml_recipient_lookalike');
  const concerns = result.findings.filter(finding => finding.kind === 'concern' && finding.code !== 'concealed_google_saml_recipient_lookalike');
  const notes = result.findings.filter(({ kind }) => kind === 'observation');
  const gaps = result.routing.kind === 'assessment_required' ? result.routing.gaps : [];
  const lines: TerminalLine[] = [];
  const switchedOff = offlineDisclosure(result);
  if (pattern) lines.push({ text: 'WARNING: Likely phishing', style: ['bold', 'red'] },
    'This Google SAML sign-in link is disguised and fills in an imitation of your address.',
    'Together, that points to an attempt to steal your password.',
    'We did not check where the link leads.');
  else if (concerns.length) lines.push({ text: 'WARNING: Suspicious email', style: ['bold', 'yellow'] });
  else if (!gaps.length) {
    if (switchedOff) lines.push('The checks that ran found no warning signs.');
    else lines.push('No warning signs found. This is not a safety verdict.');
  }

  if (switchedOff) {
    lines.push(switchedOff);
    if (!pattern && !concerns.length && !gaps.length) lines.push('This is not a safety verdict.');
  }
  if (concerns.length) lines.push(String(concerns.length) + (concerns.length === 1 ? ' warning sign found' : ' warning signs found'));
  if (gaps.length) lines.push({ text: 'Some checks could not finish', style: ['bold', 'yellow'] },
    'Parts of the message or its domains remain unchecked.');
  lines.push('No email link was opened.');
  const rules = summarizeMql(result.mqlEvaluation);

  if (rules.kind === 'evaluated') {
    lines.push(`Imported rules: ${rules.counts.match} matched, ${rules.counts.no_match} did not match, ${rules.counts.null} returned null, ${rules.counts.incomplete} incomplete, ${rules.counts.evaluation_error} failed.`,
      `${rules.unsupported} rules could not be imported. These are separate from incomplete message checks.`,
      'Imported rules are not yet calibrated and do not change warnings, assessment routing, or reporting leads.');
  } else if (rules.kind === 'unavailable') lines.push(`Requested rule evaluation failed: ${rules.reason}.`,
    'The completed checks below do not include the requested rules.');
  if (gaps.some(({ reason }) => reason.startsWith('finding_limit'))) lines.push('The count includes only recorded findings; the analysis reached its finding limit.');

  const lookupIds = new Set([...result.dns, ...result.rdap, ...result.ipRdap].map(check => check.id));
  const lookupGap = gaps.some(({ sourceId }) => lookupIds.has(sourceId));
  const contentGap = gaps.some(({ sourceId }) => !lookupIds.has(sourceId));
  if (lookupGap) lines.push('Some DNS or registration lookups did not finish.');
  if (contentGap) lines.push('Some content or comparison checks were limited. Affected records appear in the full output.');

  // Borrow npm's brief/detail split, with a separate count for observations and no severity score.
  // https://github.com/npm/npm-audit-report/blob/2354f8cfe5b8fd46a41de94b802042b37facd2d1/lib/reporters/install.js#L3-L75
  for (const [heading, findings, noun] of [['WHY THIS WAS FLAGGED', concerns, 'warning signs'], ['CONTEXT', notes, 'notes']] as const) {
    if (!findings.length) continue;
    lines.push('', { text: heading, style: 'bold' });
    const ordered = findings.toSorted((a, b) => findingOrder(a.code, a.kind) - findingOrder(b.code, b.kind));
    const shown = options.summary ? ordered.slice(0, 3) : ordered;

    for (const finding of shown) {
      const [headline, explanation] = describeFinding(result, finding);
      lines.push({ text: `  ${finding.kind === 'concern' ? '!' : '-'} ${headline}`, style: finding.kind === 'concern' ? (pattern ? 'red' : 'yellow') : 'cyan' }, `    ${explanation}`);
    }

    const omitted = findings.length - shown.length;
    if (omitted) lines.push(`  and ${omitted} more ${omitted === 1 ? noun.slice(0, -1) : noun}; omit --summary for full evidence`);
  }

  lines.push('', result.reportingCandidates.length
    ? `${result.reportingCandidates.length} possible reporting ${result.reportingCandidates.length === 1 ? 'lead' : 'leads'}; verify responsibility before reporting. No reports sent.`
    : 'No supported reporting lead was found in this run.');

  if (options.summary) {
    lines.push({ text: 'Omit --summary for recorded evidence, registrations and check limitations.', style: 'dim' });
    return terminalLines(lines, options);
  }

  const summary = lines.splice(0);
  lines.push({ text: 'RECORDED EVIDENCE', style: 'bold' });

  for (const [index, finding] of result.findings.entries()) lines.push(`- [finding${index}] ${finding.kind} / ${finding.code}: ${finding.text}`,
    `  Evidence: ${finding.evidenceIds.join(', ') || 'none'}.`);

  lines.push('', 'Coverage:');
  const counts = new Map<string, number>();

  for (const gap of result.coverage) counts.set(gap.reason, (counts.get(gap.reason) ?? 0) + 1);

  for (const { id, result: check } of [...result.dns, ...result.rdap, ...result.ipRdap]) {
    if (check.kind === 'skipped') {
      const reason = `lookup_skipped:${check.reason}`;
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
      continue;
    }
    if (check.kind === 'found') continue;

    if (check.kind === 'answered') {
      if (check.rcode !== 'NOERROR' || check.truncated) lines.push(`- ${id}: DNS ${check.rcode}, truncated=${check.truncated}`);
      continue;
    }

    let detail: string = check.kind;
    if ('reason' in check) detail += `/${check.reason}`;
    if ('status' in check) detail += `/${check.status}`;
    if ('queriedDomain' in check || 'queriedAddress' in check) detail += ` at ${check.sourceUrl}`;
    lines.push(`- ${id}: ${detail}`);
  }

  for (const gap of [...result.coverage, ...gaps.filter(gap => !result.coverage.some(item => item.sourceId === gap.sourceId && item.reason === gap.reason))]) lines.push(`- ${gap.sourceId}: ${gap.reason}`);

  for (const [reason, count] of counts) lines.push(`- ${reason} (${count})`);

  lines.push('- Fresh authentication verification, payload scanning and official-site verification were not performed.',
    '- Text reuse comparison skipped: no second message supplied.');

  lines.push('', 'Reporting candidates (no reports sent):');
  if (!result.reportingCandidates.length) lines.push('- No supported candidate found within this run.');

  for (const candidate of result.reportingCandidates) {
    let resource = 'this message';
    if (candidate.resource.kind === 'domain') resource = candidate.resource.name;
    lines.push(`- ${candidate.provider} (${candidate.serviceRole}, ${resource}): ${candidate.limitation}`,
      `  Basis: ${candidate.basis} [${candidate.evidenceIds.join(', ')}].`);
    const channel = candidate.channel;

    if (channel.kind === 'rdap_contact') {
      lines.push(`  Contact: ${channel.addresses.join(', ') || 'unavailable'}.`,
        `  Source: ${channel.sourceUrl}; retrieved ${channel.retrievedAt}.`);
    } else if (channel.kind === 'listed') {
      for (const row of channel.references) {
        for (const route of row.channels) {
          let destination = '';
          if (route.kind === 'email') destination = route.address;
          else destination = route.url;
          lines.push(`  ${destination}: ${route.condition}`);
        }

        for (const source of row.sources) lines.push(`  Source: ${source.url}; reviewed ${row.checkedAt}.`);
      }
    } else lines.push(`  Channel unavailable: ${channel.guidance}`);
  }

  lines.push('', 'Registrations (reported dates; no age or trusted receipt time inferred):');

  for (const lookup of result.rdap) {
    if (lookup.result.kind !== 'found') continue;
    const registrations = lookup.result.events.filter(({ eventAction }) => eventAction === 'registration');
    if (!registrations.length) lines.push(`- ${lookup.domain}: registration date unavailable [${lookup.id}].`);

    for (const event of registrations) {
      let validity = '';
      if (!Number.isFinite(Date.parse(event.eventDate))) validity = ' (unrecognized date)';
      lines.push(`- ${lookup.domain}: ${event.eventDate}${validity} [${lookup.id}].`);
    }

    lines.push(`  Source: ${lookup.result.sourceUrl}; retrieved ${lookup.result.retrievedAt}.`);
  }

  lines.push('', 'Network registrations (records, not verified service roles):');

  for (const lookup of result.ipRdap) {
    if (lookup.result.kind !== 'found') continue;
    const { network, sourceUrl, retrievedAt } = lookup.result;
    lines.push(`- ${lookup.address}: ${network.name ?? 'unnamed network'}; range ${network.startAddress} to ${network.endAddress} [${lookup.id}].`,
      `  Source: ${sourceUrl}; retrieved ${retrievedAt}.`);
  }

  return terminalLines([...lines, '', ...summary], options);
}

function offlineDisclosure(result: EmailAnalysis): string {
  const kinds: string[] = [];
  if (!result.lookupPermission.dns) kinds.push('DNS');
  if (!result.lookupPermission.rdap) kinds.push('domain registration');
  if (!result.lookupPermission.ipRdap) kinds.push('IP registration');
  if (!kinds.length) return '';

  // British English lists omit the comma before 'and', matching the repository's writing style.
  return `${new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(kinds)} lookups were switched off.`;
}

// Escape untrusted controls before inserting layout newlines or renderer-owned ANSI styles.
function terminalLines(lines: TerminalLine[], options: TerminalOptions): string {
  const width = Number.isFinite(options.width) && (options.width ?? 0) > 0 ? Math.max(1, Math.min(100, Math.floor(options.width ?? 80))) : 80;

  return lines.map((entry) => {
    const line = typeof entry === 'string' ? entry : entry.text;
    const escaped = line.replace(/[\x00-\x1f\x7f-\x9f\p{Cf}]/gu, (char) => `\\u{${char.codePointAt(0)?.toString(16)}}`);
    const leading = escaped.match(/^ */)?.[0].length ?? 0;
    const indent = ' '.repeat(width < 40 ? Math.min(leading, 2, width - 1) : leading);

    // wrap-ansi measures grapheme widths and normalizes display text to NFC; stored evidence stays unchanged.
    // https://github.com/chalk/wrap-ansi/blob/4e44ec236852ac3ca28a554dbc3b5fc396346f1d/index.js#L643-L663
    const wrapped = wrapAnsi(escaped.slice(leading), Math.max(1, width - indent.length), { hard: true, trim: true })
      .split('\n').map(part => indent + part).join('\n');

    const style = options.color && typeof entry !== 'string' ? entry.style : null;

    return style ? styleText(style, wrapped, { validateStream: false }) : wrapped;
  }).join('\n') + '\n';
}

function findingOrder(code: string, kind: 'concern' | 'observation'): number {
  const order = kind === 'concern'
    ? ['invisible_character_stuffing', 'invisible_url_authority', 'login_hint_recipient_lookalike',
      'domain_resemblance', 'image_action_domain_difference', 'mixed_script_label', 'invisible_ascii_word', 'html_script_construct',
      'reported_authentication', 'supplied_source_requires_assessment']
    : ['google_saml_profile_redirect', 'microsoft_oauth_authorization', 'reported_authentication'];
  const index = order.indexOf(code);

  return index < 0 ? order.length : index;
}

function describeFinding(result: Extract<EmailAnalysis, { kind: 'analyzed' }>, finding: Extract<EmailAnalysis, { kind: 'analyzed' }>['findings'][number]): [string, string] {
  const text = result.observations.text.find(item => finding.evidenceIds.includes(item.sourceId));
  const link = result.observations.links.find(item => finding.evidenceIds.includes(item.id));
  let context = text?.context ?? link?.context ?? result.observations.hosts.find(item => finding.evidenceIds.includes(item.id))?.context;
  const descriptions: Record<string, [string, string]> = {
    invisible_character_stuffing: ['Hidden characters pad the text', 'Hidden characters appear in long runs or make up much of the text.'],
    invisible_ascii_word: ['Hidden characters split words', 'Check the original spellings for hidden characters between letters.'],
    soft_hyphen_word: ['Words contain optional line breaks', 'Soft hyphens can mark normal places to wrap a word across lines.'],
    invisible_url_authority: ['A link hides invisible characters', 'Browsers drop them, so the link works while its real spelling stays hidden.'],
    google_saml_profile_redirect: ["This Google SAML sign-in link can pass you to someone else's login page", "Companies can set up Google to send sign-ins to their own login page, and this link picks one of those. Seeing google.com in the link doesn't tell you who runs that page."],
    microsoft_oauth_authorization: ['A Microsoft link requests app access', 'The app and any access granted to it have not been verified.'],
    login_hint_recipient_lookalike: ['The sign-in link imitates your address', 'It fills in the same name before the @, but on a domain made to look like yours.'],
    mixed_script_label: ['A domain mixes writing systems', 'This combination needs inspection; it does not identify an impersonated brand.'],
    image_action_domain_difference: ['An image and link use different domains', 'Their registration domains differ. This alone does not show deception or who is responsible.'],
    domain_resemblance: ['A domain resembles a reference domain', 'Similar spelling needs review; it does not prove impersonation.'],
    html_script_construct: ['The email contains script-related HTML', 'Execution was not tested; the email app may block this code.'],
    script_keyword_indicators: ['Script text contains review hints', 'These keywords also occur in comments and quoted strings; they do not prove obfuscation.'],
    css_hiding_declaration: ['Styles may hide email content', 'Other styles may override these settings. Legitimate emails also hide preview text.'],
    reported_authentication: ['The email reports an authentication result', 'This is a supplied header claim. Fresh verification was not performed.'],
    supplied_source_requires_assessment: ['A supplied source needs review', 'Its authority and relevance to the message date have not been independently verified.'],
  };
  let [headline, explanation] = (Object.hasOwn(descriptions, finding.code) ? descriptions[finding.code] : undefined) ?? [finding.kind === 'concern' ? 'Another finding needs review' : 'Another observation was recorded',
    'The full output includes the recorded finding and its evidence.'];

  if (text && finding.code === 'invisible_character_stuffing') {
    const field = text.field === 'subject' ? 'subject' : 'body';
    headline = `Hidden characters pad the ${field}`;
    explanation = `The ${field} contains ${text.unicode.count} hidden characters, including a run of ${text.unicode.longestRun}.`;
    if (result.coverage.some(gap => gap.sourceId === text.sourceId && gap.reason.startsWith('subject_decoding_'))) explanation += ' Only the readable part was counted.';
  }

  if (text && finding.code === 'invisible_ascii_word') {
    const count = text.unicode.asciiWordInterruptions - text.unicode.softHyphenWordInterruptions;
    explanation = `Hidden characters interrupt English letters in ${count} ${count === 1 ? 'place' : 'places'}, excluding optional line breaks.`;
  }

  if (link && finding.code === 'invisible_url_authority') {
    const count = link.result.authorityUnicode.count;
    explanation = count === 1
      ? "The link's web address hides 1 invisible character. Browsers drop it, so the link works while its real spelling stays hidden."
      : `The link's web address hides ${count} invisible characters. Browsers drop them, so the link works while its real spelling stays hidden.`;
  }

  if (link?.result.signIn.kind === 'microsoft_oauth' && finding.code === 'microsoft_oauth_authorization') {
    const signIn = link.result.signIn;
    if (signIn.mailboxAccessRequested) explanation = 'Mailbox access is requested. ' + explanation;
    if (signIn.offlineAccessRequested) explanation = 'Continued access while you are away is requested. ' + explanation;
  }

  if (finding.code === 'image_action_domain_difference') {
    const hosts = result.observations.hosts.filter(host => finding.evidenceIds.includes(host.id));
    const image = hosts.find(host => host.role === 'image');
    const action = hosts.find(host => host.role === 'action');
    if (image && action) explanation = 'The image uses ' + image.host + ', while a link in the same content goes to ' + action.host + '. Their registration domains differ.';
  }

  if (finding.code === 'domain_resemblance') {
    const comparison = result.comparisons.find(item => finding.evidenceIds.includes(item.id));

    if (comparison?.result.kind === 'compared' && comparison.result.relationship === 'different_domain') {
      const source = { operator: 'your chosen reference', directory_candidate: 'a directory candidate, not a verified brand', message_image: 'an image domain in this email' }[comparison.referenceSource];
      const methods = comparison.result.resemblance.map(match => ({ character_swap: 'swapped adjacent letters', confusable_label: 'lookalike Unicode letters', folded_label: 'matching letters after accents are removed', label_contained: 'a reference name inside a longer name', registrable_domain_embedded: 'a reference domain inside the hostname' })[match.kind]);
      explanation = `${comparison.result.observed.ascii} resembles ${comparison.result.reference.ascii}: ${[...new Set(methods)].join('; ')}. Reference: ${source}.`;
    }
  }

  if (finding.code === 'html_script_construct') {
    for (const html of result.observations.html) {
      const script = html.result.scripts.find((_, index) => finding.evidenceIds.includes(`${html.sourceId}/script${index}`));
      if (!script) continue;
      const construct = { script_element: 'a script element', external_script: 'an external script reference',
        event_handler_candidate: 'a possible event handler', javascript_url: 'a JavaScript link or action' }[script.construct.kind];
      explanation = `The HTML contains ${construct}. Execution was not tested.`;
      context = script.quoteContext;
      if (result.message.parts.find(part => part.id === html.sourceId)?.messageId !== 'message') context = 'embedded_message';
    }
  }

  if (finding.code === 'supplied_source_requires_assessment') {
    const note = result.sourceNotes.find(item => finding.evidenceIds.includes(item.id));
    if (note) explanation = `The source ${note.relation === 'supports_concern' ? 'supports' : 'disputes'} the concern. Relevance to the message date: ${note.messageDateApplicability.replaceAll('_', ' ')}. Its authority is unverified.`;
  }
  if (context === 'marked_quote') explanation = 'In quoted content: ' + explanation;
  if (context === 'embedded_message') explanation = 'In an embedded message: ' + explanation;
  return [headline, explanation];
}
