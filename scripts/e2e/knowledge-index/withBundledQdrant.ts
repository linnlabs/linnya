import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

export async function withBundledQdrant(binary: string, root: string, config: string, exercise: (url: string) => Promise<void>): Promise<void> {
  const configPath = join(root, 'config.yaml');
  await writeFile(configPath, config);
  const child = spawn(binary, ['--config-path', configPath], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, QDRANT__TELEMETRY_DISABLED: 'true' },
  });
  const stderr: string[] = [];
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => stderr.push(chunk));
  const output = createInterface({ input: child.stdout });
  const exit = new Promise<void>(resolve => child.once('close', () => resolve()));
  try {
    const url = await new Promise<string>((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', code => reject(new Error(`Qdrant exited before binding (${code}): ${stderr.join('')}`)));
      output.on('line', line => {
        const match = /actix_server::server: starting service: .*listening on: (127\.0\.0\.1:\d+)/u.exec(line);
        if (match) resolve(`http://${match[1]}`);
      });
      AbortSignal.timeout(20_000).addEventListener('abort', () => reject(new Error('Qdrant did not bind in 20 seconds')), { once: true });
    });
    await exercise(url);
  } finally {
    child.kill();
    await exit;
    output.close();
  }
}
