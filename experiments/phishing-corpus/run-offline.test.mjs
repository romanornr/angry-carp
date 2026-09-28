import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const newline of ['\n', '\r\n']) {
  test(`offline mbox runner preserves message boundaries and private results with ${JSON.stringify(newline)}`, async () => {
    const folder = await mkdtemp(join(tmpdir(), 'angry-carp-mbox-'));
    const input = join(folder, 'messages.mbox');
    const output = join(folder, 'results.json');
    const script = new URL('./run-offline.mjs', import.meta.url);
    const envelope = 'From sender@example.com Mon Sep 28 12:00:00 2026';
    const raw = [envelope, 'From: sender@example.com', 'Subject: first', '',
      '>From escaped body content', 'last content line', envelope,
      'From: sender@example.com', 'Subject: second', '', 'second body', ''].join(newline);
    try {
      await writeFile(input, raw);
      execFileSync(process.execPath, [script.pathname, input, output], { stdio: 'pipe' });
      const result = JSON.parse(await readFile(output, 'utf8'));
      assert.equal(result.summary.messages, 2);
      assert.equal(result.summary.analyzed, 2);
      assert.deepEqual(result.perMessage.map(({ subject }) => subject), ['first', 'second']);
      assert.equal((await stat(output)).mode & 0o777, 0o600);
      const saved = await readFile(output);
      assert.throws(() => execFileSync(process.execPath, [script.pathname, input, output], { stdio: 'pipe' }));
      assert.deepEqual(await readFile(output), saved);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });
}
