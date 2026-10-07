import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { comparePacks } from './benchmark-mql.mjs';

function selectPack(report, pack, file) {
  const selected = report.packs.filter(item => item.name === pack);
  if (selected.length !== 1) throw new Error(`${file}: expected exactly one pack named ${pack}`);
  return selected[0];
}

const identity = row => JSON.stringify([row.corpus, row.sha256]);

function indexRows(report, file) {
  const rows = new Map();
  for (const row of report.rows) {
    const key = identity(row);
    if (rows.has(key)) throw new Error(`${file}: duplicate corpus and sha256 pair`);
    rows.set(key, row);
  }
  return rows;
}

export function joinAndCompare(before, after, {
  profile = 'source_context', pack = 'candidate', beforeFile = 'BEFORE', afterFile = 'AFTER',
} = {}) {
  const beforePack = selectPack(before, pack, beforeFile);
  const afterPack = selectPack(after, pack, afterFile);
  const beforeRows = indexRows(before, beforeFile);
  const afterRows = indexRows(after, afterFile);
  const corpora = [...new Set([...before.rows, ...after.rows].map(row => row.corpus))].sort();
  const excluded = new Map(corpora.map(corpus => [corpus, { before: 0, after: 0 }]));
  const rows = [];
  for (const [key, beforeRow] of beforeRows) {
    const afterRow = afterRows.get(key);
    if (!afterRow) {
      excluded.get(beforeRow.corpus).before++;
      continue;
    }
    rows.push({ corpus: afterRow.corpus, sha256: afterRow.sha256, policy: afterRow.policy,
      evaluations: [
        ...(beforeRow.evaluations ?? []).filter(item => item.pack === pack).map(item => ({ ...item, pack: 'baseline' })),
        ...(afterRow.evaluations ?? []).filter(item => item.pack === pack).map(item => ({ ...item, pack: 'candidate' })),
      ] });
  }
  for (const [key, row] of afterRows) {
    if (!beforeRows.has(key)) excluded.get(row.corpus).after++;
  }
  // Reuse the runner's classification so an incomplete rule result is never a gain or loss.
  // Before and after evaluations take its baseline and candidate roles.
  // https://github.com/romanornr/angry-carp/blob/0b01b73/experiments/phishing-corpus/benchmark-mql.mjs#L171-L221
  const comparisons = comparePacks(rows, [{ ...beforePack, name: 'baseline' }, { ...afterPack, name: 'candidate' }])
    .filter(item => item.profile === profile);
  return { before, after, beforePack, afterPack, profile, pack, beforeFile, afterFile, corpora, excluded, comparisons };
}

function fieldCounts(report, profile, pack, file) {
  const counts = new Map();
  for (const row of report.rows) {
    for (const evaluation of row.evaluations ?? []) {
      if (evaluation.profile !== profile || evaluation.pack !== pack) continue;
      let state;
      let reason;
      if (evaluation.kind !== 'evaluated') {
        state = 'not_evaluated';
        reason = evaluation.kind;
      } else {
        const fields = evaluation.fields.filter(field => field.field === 'body.links');
        if (fields.length !== 1) throw new Error(`${file}: expected exactly one body.links field per evaluated selection`);
        state = fields[0].state;
        reason = fields[0].reason ?? '';
      }
      const key = JSON.stringify([row.corpus, state, reason]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

function matchCount(report, selectedPack, profile, corpus, id, file) {
  if (!selectedPack.supported.some(item => item.rule.id === id)) return 'not in pack';
  const groups = report.summary.filter(item => item.profile === profile && item.pack === selectedPack.name && item.corpus === corpus);
  if (groups.length !== 1 || !Object.hasOwn(groups[0].rules, id)) {
    throw new Error(`${file}: missing or ambiguous selected summary for corpus ${corpus}, rule ${id}`);
  }
  return groups[0].rules[id].match;
}

const cell = value => String(value).replaceAll('|', '\\|').replaceAll('\r', ' ').replaceAll('\n', ' ');
const tableRow = values => `| ${values.map(cell).join(' | ')} |`;
const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;

// Adopt the runner's lines-array formatter to keep Markdown assembly separate from stdout.
// https://github.com/romanornr/angry-carp/blob/0b01b73/experiments/phishing-corpus/benchmark-mql.mjs#L343-L363
export function formatComparison(result) {
  const { before, after, beforePack, afterPack, profile, pack, beforeFile, afterFile, corpora, excluded, comparisons } = result;
  const lines = ['# Runs', '', '| Run | Revision | Supported rules | Rows excluded as unmatched |', '| --- | --- | ---: | ---: |'];
  for (const [label, report, selectedPack] of [['before', before, beforePack], ['after', after, afterPack]]) {
    const total = [...excluded.values()].reduce((sum, counts) => sum + counts[label], 0);
    lines.push(tableRow([label, report.metadata.revision.slice(0, 8), selectedPack.supported.length, total]));
  }
  lines.push('', '| Corpus | Before unmatched | After unmatched |', '| --- | ---: | ---: |');
  for (const corpus of corpora) lines.push(tableRow([corpus, excluded.get(corpus).before, excluded.get(corpus).after]));

  const beforeFields = fieldCounts(before, profile, pack, beforeFile);
  const afterFields = fieldCounts(after, profile, pack, afterFile);
  const fieldKeys = [...new Set([...beforeFields.keys(), ...afterFields.keys()])].map(key => JSON.parse(key))
    .sort((left, right) => lexical(left[0], right[0]) || lexical(left[1], right[1]) || lexical(left[2], right[2]));
  lines.push('', '# body.links availability', '', '| Corpus | State | Reason | Before | After | Delta |', '| --- | --- | --- | ---: | ---: | ---: |');
  for (const fields of fieldKeys) {
    const key = JSON.stringify(fields);
    const oldCount = beforeFields.get(key) ?? 0;
    const newCount = afterFields.get(key) ?? 0;
    lines.push(tableRow([...fields, oldCount, newCount, newCount - oldCount]));
  }

  const names = new Map([...beforePack.supported, ...afterPack.supported].map(({ rule }) => [rule.id, rule.name]));
  const ids = [...names.keys()].sort();
  lines.push('', '# Matches per rule', '', '| Corpus | Rule id | Rule name | Before matches | After matches |', '| --- | --- | --- | ---: | ---: |');
  for (const corpus of corpora) {
    for (const id of ids) {
      lines.push(tableRow([corpus, id, names.get(id),
        matchCount(before, beforePack, profile, corpus, id, beforeFile),
        matchCount(after, afterPack, profile, corpus, id, afterFile)]));
    }
  }

  const ordered = [...comparisons].sort((left, right) => lexical(left.corpus, right.corpus));
  lines.push('', '# Comparison per rule', '', '| Corpus | Rule id | New | Lost | Overlap | Incomparable |', '| --- | --- | ---: | ---: | ---: | ---: |');
  for (const group of ordered) {
    for (const id of Object.keys(group.perRule).sort()) {
      const counts = group.perRule[id];
      lines.push(tableRow([group.corpus, id, counts.new.length, counts.lost.length, counts.overlap.length, counts.incomparable.length]));
    }
  }
  lines.push('', '## New and lost sha256 prefixes', '', '| Corpus | Rule id | New | Lost |', '| --- | --- | --- | --- |');
  for (const group of ordered) {
    for (const id of Object.keys(group.perRule).sort()) {
      const counts = group.perRule[id];
      if (!counts.new.length && !counts.lost.length) continue;
      lines.push(tableRow([group.corpus, id, counts.new.map(hash => hash.slice(0, 12)).sort().join(', '),
        counts.lost.map(hash => hash.slice(0, 12)).sort().join(', ')]));
    }
  }
  lines.push('');
  return lines.join('\n');
}

function readReport(file) {
  const text = readFileSync(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new Error(`${file}: invalid report JSON`, { cause });
  }
}

// Adopt the runner's entry guard so importing the comparison never starts the CLI.
// Its parseArgs setup gains the two positional report paths.
// https://github.com/romanornr/angry-carp/blob/0b01b73/experiments/phishing-corpus/benchmark-mql.mjs#L365-L375
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    profile: { type: 'string', default: 'source_context' }, pack: { type: 'string', default: 'candidate' },
  } });
  if (positionals.length !== 2) throw new Error('Usage: node compare-packs-across-runs.mjs BEFORE AFTER [--profile P] [--pack K]');
  const [beforeFile, afterFile] = positionals;
  const result = joinAndCompare(readReport(beforeFile), readReport(afterFile), { ...values, beforeFile, afterFile });
  process.stdout.write(formatComparison(result));
}
