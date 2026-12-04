import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { recordingRetentionDays } from '../definitions/recording.mjs';

export async function writeJson(directory, name, data) {
  const file = join(directory, name);
  await writeFile(`${file}.tmp`, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

export async function openJournal(file, onError) {
  const handle = await open(file, 'wx', 0o600);
  let tail = Promise.resolve();
  let failed = false;
  return {
    append(entry) {
      tail = tail
        .then(async () => {
          if (!failed) await handle.writeFile(JSON.stringify(entry) + '\n');
        })
        .catch(error => {
          failed = true;
          onError(error);
        });
    },
    async close() {
      await tail;
      await handle.close();
    },
  };
}

export async function prepareRecordingRoot(root) {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const cutoff = Date.now() - recordingRetentionDays * 86_400_000;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d{4}-\d\d-\d\dT[\d.-]+Z-[\da-f-]{36}$/.test(entry.name))
      continue;
    const dir = join(root, entry.name);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) continue;
      throw error;
    }
    if (
      manifest.id === entry.name &&
      ['complete', 'partial', 'failed'].includes(manifest.status) &&
      manifest.stoppedAt < cutoff
    ) {
      await rm(dir, { recursive: true });
    }
  }
}

export async function* jsonLines(file) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity }))
      if (line) yield JSON.parse(line);
  } finally {
    stream.destroy();
  }
}

// 现有控制台日志按本地日历切文件。只从可能覆盖这次录制的文件取原始行。
export async function copyRendererLog(directory, start, end, destination, locate) {
  const dateName = ms => {
    const d = new Date(ms);
    return `renderer-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.jsonl`;
  };
  const first = dateName(start),
    last = dateName(end);
  let files;
  try {
    files = await readdir(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  for (const file of files.sort()) {
    if (!/^renderer-\d{4}-\d{2}-\d{2}\.jsonl$/.test(file) || file < first || file > last) continue;
    for await (const row of jsonLines(join(directory, file))) {
      if (row.time >= start && row.time <= end)
        destination.append({ ...row, ...locate(row.time), source: file });
    }
  }
}
