/**
 * Checks the Go engine's report before analysis uses it.
 * Go defines evidence version 1 and the mql-subset-3 report.
 * Tests run the real engine binary against this schema.
 * Summaries hide rule text and diagnostics from the model.
 */
import * as v from 'valibot';

export type EvidenceField<T> = { state: 'present'; value: T; evidence_ids: string[] }
  | { state: 'absent'; evidence_ids: string[] }
  | { state: 'unavailable'; reason: string };

export type DecodedQuery = { key: string; values: string[] }[];

type Link = { evidence_id: string; fields: {
  'href_url.fragment': EvidenceField<string>; 'href_url.query_params_decoded': EvidenceField<DecodedQuery>;
  'href_url.url': EvidenceField<string>; 'href_url.path': EvidenceField<string>; 'href_url.domain.domain': EvidenceField<string>;
  'href_url.query_params': EvidenceField<string>; 'href_url.domain.root_domain': EvidenceField<string>; 'display_text': EvidenceField<string>;
} };

export type MqlEvidence = { version: 1; fields: {
  'type.inbound': EvidenceField<boolean>;
  'recipients.to[0].email.email': EvidenceField<string>;
  'recipients.to[0].email.domain.valid': EvidenceField<boolean>;
  'sender.display_name': EvidenceField<string>;
  'sender.email.domain.domain': EvidenceField<string>;
  'sender.email.domain.root_domain': EvidenceField<string>;
  'subject.base': EvidenceField<string>;
  'body.html.raw': EvidenceField<string>;
  'body.links': EvidenceField<Link[]>;
} };

const identifier = v.pipe(v.string(), v.minLength(1), v.maxLength(256));
const strings = v.array(v.string());
const reference = v.strictObject({ field: v.string(), evidence_ids: strings });
const common = { rule_id: identifier, revision: identifier };

// Mirrors the engine's Failure constants, and any other reason fails report validation.
const failure = v.picklist(['cost_limit', 'message_cost_limit', 'input_limit', 'deadline', 'cancelled', 'internal']);
const resultSchema = v.variant('kind', [
  v.strictObject({ ...common, kind: v.literal('match'), details: v.strictObject({ inputs: v.array(reference),
    witnesses: v.array(v.strictObject({ source_offset: v.pipe(v.number(), v.integer(), v.minValue(0)), evidence_ids: strings })), witnesses_complete: v.boolean(),
    witness_failure: v.optional(failure) }) }),
  v.strictObject({ ...common, kind: v.literal('no_match'), details: v.strictObject({}) }),
  v.strictObject({ ...common, kind: v.literal('null'), details: v.strictObject({}) }),
  v.strictObject({ ...common, kind: v.literal('incomplete'), details: v.strictObject({ missing: v.array(v.strictObject({ field: v.string(), reason: v.string() })) }) }),
  v.strictObject({ ...common, kind: v.literal('evaluation_error'), details: v.strictObject({ reason: failure }) }),
]);
const reportSchema = v.strictObject({
  engine_version: v.literal('mql-subset-3'),
  exclusion_policy: v.literal('individual_rules_only; global simulation exclusions are not applied'),
  supported: v.pipe(v.array(v.strictObject({
    rule: v.strictObject({ id: identifier, name: identifier, revision: identifier, path: identifier }),
    yaml_sha256: v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/)),
    requirements: v.strictObject({ fields: strings, functions: strings }),
  })), v.maxLength(2048)),
  unsupported: v.pipe(v.array(v.strictObject({ path: v.string(), yaml_sha256: v.string(), diagnostic: v.strictObject({
    code: v.string(), message: v.string(), offset: v.number(), line: v.number(), column: v.number(),
  }) })), v.maxLength(2048)),
  results: v.optional(v.pipe(v.array(resultSchema), v.maxLength(2048)), []),
});

export type MqlEvaluation = { kind: 'not_requested' }
  | { kind: 'evaluated'; projection: 'angry-carp-mql-v1'; report: v.InferOutput<typeof reportSchema> }
  | { kind: 'unavailable'; reason: 'cancelled' | 'input_limit' | 'process_failure' | 'invalid_report' };

export type MqlExecution = Exclude<MqlEvaluation, { kind: 'not_requested' }>;
export type MqlEvaluator = (message: MqlEvidence, signal: AbortSignal) => Promise<MqlExecution>;

/** Checks that results match the listed rules, not only their shape. Evidence IDs must exist in the message. */
export function parseMqlReport(value: unknown, message: MqlEvidence, revision: string): MqlExecution {
  const parsed = v.safeParse(reportSchema, value);
  if (!parsed.success) return { kind: 'unavailable', reason: 'invalid_report' };
  const report = parsed.output;
  const rules = new Map(report.supported.map(({ rule }) => [rule.id, rule]));
  const evaluated = new Set<string>();
  const references = new Map<string, Set<string>>();
  const linkIds = new Set<string>();

  for (const [path, field] of Object.entries(message.fields)) {
    if (field.state !== 'unavailable') references.set(path, new Set(field.evidence_ids));
  }

  const links = message.fields['body.links'];

  if (links.state === 'present') {
    for (const link of links.value) {
      linkIds.add(link.evidence_id);

      for (const [path, field] of Object.entries(link.fields)) {
        if (field.state !== 'unavailable') references.set(`body.links[].${path}@${link.evidence_id}`, new Set(field.evidence_ids));
      }
    }
  }
  if (rules.size !== report.supported.length || report.results.length !== rules.size) return { kind: 'unavailable', reason: 'invalid_report' };
  if (report.supported.some(({ rule }) => rule.revision !== revision)) return { kind: 'unavailable', reason: 'invalid_report' };

  for (const result of report.results) {
    if (!rules.has(result.rule_id) || evaluated.has(result.rule_id) || result.revision !== revision) return { kind: 'unavailable', reason: 'invalid_report' };
    evaluated.add(result.rule_id);

    if (result.kind === 'match') {
      // Explanation is all or nothing: a failed pass names its reason and keeps no partial witnesses.
      const { witnesses, witnesses_complete: complete, witness_failure: failure } = result.details;
      if (complete ? failure !== undefined : failure === undefined || witnesses.length > 0) return { kind: 'unavailable', reason: 'invalid_report' };
      if (result.details.inputs.some(input => !references.has(input.field) || input.evidence_ids.length === 0
          || input.evidence_ids.some(id => !references.get(input.field)?.has(id)))
        || result.details.witnesses.some(witness => witness.evidence_ids.some(id => !linkIds.has(id)))) return { kind: 'unavailable', reason: 'invalid_report' };
    }
  }

  return { kind: 'evaluated', projection: 'angry-carp-mql-v1', report };
}

/** Only fixed status names and counts may leave the private rule report. */
export function summarizeMql(evaluation: MqlEvaluation) {
  if (evaluation.kind !== 'evaluated') return evaluation;
  const counts = { match: 0, no_match: 0, null: 0, incomplete: 0, evaluation_error: 0 };

  for (const result of evaluation.report.results) counts[result.kind]++;

  return { kind: 'evaluated', projection: evaluation.projection, policy: 'not_used_for_warning_or_routing',
    supported: evaluation.report.supported.length, unsupported: evaluation.report.unsupported.length, counts } as const;
}
