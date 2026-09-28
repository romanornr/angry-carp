// Runs Angry Carp offline over an mbox of known phishing and counts which findings fire.
// Usage: node experiments/phishing-corpus/run-offline.mjs <mbox> <results.json>
// Lookups are switched off, so only checks that read the email itself run.
// The corpus and results stay in git-ignored folders; this script only reads and counts.
import { readFile, writeFile } from 'node:fs/promises';
import { analyzeEmail } from '@angry-carp/checks/email-analysis';
import { loadBrandDirectory } from '@angry-carp/checks/brands/local';

const [mboxPath, resultsPath] = process.argv.slice(2);
if (!mboxPath || !resultsPath) throw new Error('Usage: run-offline.mjs <mbox> <results.json>');

// This runner accepts mboxo/mboxrd framing: unescaped "From " lines delimit messages.
// Lines inside a message that start with ">From " were escaped when the mbox was written.
// https://datatracker.ietf.org/doc/html/rfc4155#appendix-A
function splitMbox(text) {
  const messages = [];
  let current = null;

  for (const line of text.split('\n')) {
    if (line.startsWith('From ')) {
      if (current) messages.push(current.join('\n'));
      current = [];
      continue;
    }
    current?.push(line.replace(/^>(>*From )/, '$1'));
  }
  if (current) messages.push(current.join('\n'));

  return messages;
}

const directory = await loadBrandDirectory();
const messages = splitMbox(await readFile(mboxPath, 'latin1'));
const offline = { dns: false, rdap: false, ipRdap: false };
const perMessage = [];

for (const [index, raw] of messages.entries()) {
  const result = await analyzeEmail(Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'latin1'), { directory, network: offline });
  if (result.kind !== 'analyzed') { perMessage.push({ index, kind: result.kind, reason: result.reason }); continue; }

  const concerns = result.findings.filter(({ kind }) => kind === 'concern').map(({ code }) => code);
  const notes = result.findings.filter(({ kind }) => kind === 'observation').map(({ code }) => code);
  const subject = /^Subject:\s*(.*)$/mi.exec(raw)?.[1]?.slice(0, 100) ?? '';
  perMessage.push({ index, kind: 'analyzed', subject, concerns, notes, routing: result.routing.kind });
}

const analyzed = perMessage.filter(({ kind }) => kind === 'analyzed');
const count = (codes) => codes.reduce((map, code) => map.set(code, (map.get(code) ?? 0) + 1), new Map());
const messagesWith = (key) => count(analyzed.flatMap((message) => [...new Set(message[key])]));

const summary = {
  corpus: mboxPath,
  messages: messages.length,
  analyzed: analyzed.length,
  inputFailures: perMessage.length - analyzed.length,
  withAtLeastOneConcern: analyzed.filter(({ concerns }) => concerns.length).length,
  withOnlyNotes: analyzed.filter(({ concerns, notes }) => !concerns.length && notes.length).length,
  withNoFinding: analyzed.filter(({ concerns, notes }) => !concerns.length && !notes.length).length,
  messagesPerConcern: Object.fromEntries([...messagesWith('concerns')].sort((a, b) => b[1] - a[1])),
  messagesPerNote: Object.fromEntries([...messagesWith('notes')].sort((a, b) => b[1] - a[1])),
};

await writeFile(resultsPath, JSON.stringify({ summary, perMessage }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
console.log(JSON.stringify(summary, null, 2));
