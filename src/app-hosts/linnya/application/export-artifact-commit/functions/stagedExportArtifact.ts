import { prepareBackendRendererRequestMailboxRoot } from '../../../adapters/backend-renderer-requests';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExportArtifactStreamRequest } from '@linnya/plugin-host-contract/backend/exportArtifact';

export interface ExportArtifactStage {
  readonly id: string;
  readonly byteLength: number;
  readonly sha256: string;
}

// 二进制属于当前 Desktop 的私有 mailbox。插件只给出字节，不接触暂存路径和保存框路径。
export async function withStagedExport<T>(
  root: string,
  request: ExportArtifactStreamRequest,
  publish: (stage: ExportArtifactStage) => Promise<T>
): Promise<T> {
  const id = randomUUID();
  const directory = join(root, 'export-' + id);
  await prepareBackendRendererRequestMailboxRoot(root);
  await mkdir(directory, { mode: 0o700 });
  const hash = createHash('sha256');
  let byteLength = 0;
  async function* content() {
    for await (const chunk of request.chunks) {
      request.signal?.throwIfAborted();
      hash.update(chunk);
      byteLength += chunk.byteLength;
      yield chunk;
    }
  }
  try {
    await writeFile(join(directory, 'content'), content(), {
      flag: 'wx',
      mode: 0o600,
      signal: request.signal,
    });
    request.signal?.throwIfAborted();
    if (!byteLength) throw new Error('导出文件内容为空。');
    return await publish({ id, byteLength, sha256: hash.digest('hex') });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function* readStagedExport(
  root: string,
  stage: ExportArtifactStage,
  signal: AbortSignal
) {
  const handle = await open(join(root, 'export-' + stage.id, 'content'), 'r');
  const hash = createHash('sha256');
  let size = 0;
  try {
    // 用同一个文件描述符读到结尾，校验完成后目标写入端才执行原子 rename。
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      const chunk = buffer.subarray(0, bytesRead);
      size += chunk.byteLength;
      if (size > stage.byteLength) throw new Error('导出暂存文件长度不符。');
      hash.update(chunk);
      yield chunk;
    }
    if (size !== stage.byteLength || hash.digest('hex') !== stage.sha256)
      throw new Error('导出暂存文件校验失败。');
  } finally {
    await handle.close();
  }
}
