/**
 * Runs a caller-selected local MQL engine with bounded private evidence on stdin.
 * Arguments bypass a shell. No automatic install, rule update, or network request
 * is performed. The executable is operator-trusted code, not a sandboxed plugin.
 */
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { parseMqlReport, type MqlEvaluator, type MqlExecution } from '../mql/protocol.ts';

export function createMqlEvaluator({ executable, rulesDirectory, revision }: {
  executable: string; rulesDirectory: string; revision: string;
}): MqlEvaluator {
  const binary = resolve(executable);
  const args = ['evaluate', '--rules', resolve(rulesDirectory), '--revision', revision];

  return async (message, signal) => {
    if (signal.aborted) return { kind: 'unavailable', reason: 'cancelled' };
    const payload = JSON.stringify(message);
    if (Buffer.byteLength(payload) > 1024 * 1024) return { kind: 'unavailable', reason: 'input_limit' };

    return new Promise<MqlExecution>((done) => {
      let inputFailed = false;
      const process = execFile(binary, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024,
        timeout: 35_000, signal, killSignal: 'SIGKILL', windowsHide: true }, (error, stdout) => {
        if (signal.aborted) { done({ kind: 'unavailable', reason: 'cancelled' }); return; }
        if (error || inputFailed) { done({ kind: 'unavailable', reason: 'process_failure' }); return; }
        let value: unknown;

        try { value = JSON.parse(stdout); }
        catch { done({ kind: 'unavailable', reason: 'invalid_report' }); return; }

        done(parseMqlReport(value, message, revision));
      });
      process.stdin?.on('error', () => { inputFailed = true; process.kill('SIGKILL'); });
      process.stdin?.end(payload);
    });
  };
}
