import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { repoRoot } from '../../development/features/desktop-probe/definitions/probeContract.mjs';

const json = JSON.stringify;
export function terminal(connectionFile) {
  return (args, input, exit = 0) => new Promise((resolve, reject) => {
    const env = { ...process.env, LINNYA_CLI_CONNECTION_FILE: connectionFile };
    const child = execFile('pnpm', ['-s', 'linnya:cli', ...args], { cwd: repoRoot, env, timeout: 60_000 },
      (error, stdout, stderr) => {
        try {
          assert.equal(error?.code ?? 0, exit, stderr);
          resolve(JSON.parse(stdout));
        } catch (failure) { reject(failure); }
      });
    child.stdin.end(input ? json(input) : '');
  });
}
