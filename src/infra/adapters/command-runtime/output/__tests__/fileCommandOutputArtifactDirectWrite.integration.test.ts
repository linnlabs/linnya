import { createHash } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  CommandOutputArtifactOwnerSchema,
  CommandOutputSequenceSchema,
  parseCommandOutputArtifactManifest,
} from '../../../../../domains/commands/definitions/commandOutputArtifact';
import {
  createFileCommandOutputArtifactPort,
  type CommandOutputArtifactFileOperations,
} from '../createFileCommandOutputArtifactPort';
import { deriveCommandOutputArtifactRelativePaths } from '../functions/deriveCommandOutputArtifactRelativePaths';

const EXECUTION_ID = 'command_execution_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d9a';
const OWNER_GENERATION_ID = 'command_owner_018f47a8-7f3c-4cc7-8b8c-aea6ce8f4d9b';
const temporaryRoots: string[] = [];

function createOwner(suffix = 'default') {
  return CommandOutputArtifactOwnerSchema.parse({
    identity: {
      conversation_id: `conversation/direct-artifact-${suffix}`,
      agent_run_id: 'run-direct',
      origin_tool_call_id: 'shell-call-direct',
      command_execution_id: EXECUTION_ID,
      owner_generation_id: OWNER_GENERATION_ID,
      created_at_ms: 1_785_499_200_000,
    },
    instance_id: 'default',
  });
}

async function createStorageRoot(): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-command-direct-artifact-'));
  temporaryRoots.push(root);
  return root;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function executionDirectory(storageRoot: string, owner: ReturnType<typeof createOwner>): string {
  const relative = deriveCommandOutputArtifactRelativePaths(owner, 'pipe');
  return path.join(storageRoot, ...relative.directorySegments);
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => (
    fsp.rm(root, { recursive: true, force: true })
  )));
});

describe('file command output artifact direct pipe write', () => {
  it('prepareDirectPipeWriteTargets 先关闭宿主写句柄，prelaunch discard 不重复关闭且清目录', async () => {
    const storageRoot = await createStorageRoot();
    const owner = createOwner('prelaunch-discard');
    const closeCounts = new Map<string, number>();
    const operations: CommandOutputArtifactFileOperations = {
      async ensureDirectory(directoryPath) {
        await fsp.mkdir(directoryPath, { recursive: true });
      },
      async createDirectory(directoryPath) {
        await fsp.mkdir(directoryPath);
      },
      async openExclusive(filePath) {
        const handle = await fsp.open(filePath, 'wx');
        return {
          async write(bytes, offset, length, position) {
            const result = await handle.write(bytes, offset, length, position);
            return { bytesWritten: result.bytesWritten };
          },
          async close() {
            closeCounts.set(filePath, (closeCounts.get(filePath) ?? 0) + 1);
            await handle.close();
          },
        };
      },
      async rename(sourcePath, destinationPath) {
        await fsp.rename(sourcePath, destinationPath);
      },
      async removeFile(filePath) {
        await fsp.unlink(filePath);
      },
      async removeDirectory(directoryPath) {
        await fsp.rm(directoryPath, { recursive: true, force: true });
      },
    };
    const port = createFileCommandOutputArtifactPort({ storageRoot, operations });
    const opened = await port.open({ owner, mode: 'pipe' });
    expect(opened.status).toBe('opened');
    if (opened.status !== 'opened') return;

    const targets = await opened.writer.prepareDirectPipeWriteTargets?.();
    expect(targets).toBeDefined();
    if (!targets) return;
    expect(closeCounts.get(targets.stdoutPath)).toBe(1);
    expect(closeCounts.get(targets.stderrPath)).toBe(1);

    await expect(opened.writer.discardBeforeSourceStart()).resolves.toEqual({
      status: 'discarded',
    });
    expect(closeCounts.get(targets.stdoutPath)).toBe(1);
    expect(closeCounts.get(targets.stderrPath)).toBe(1);
    await expect(fsp.stat(executionDirectory(storageRoot, owner))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('小输出快路径：全量 inline 交付且盘面大小与 sha256 一致时零二次读盘', async () => {
    const storageRoot = await createStorageRoot();
    const owner = createOwner('small-fast-path');
    let readOpenCount = 0;
    const operations: CommandOutputArtifactFileOperations = {
      async ensureDirectory(directoryPath) {
        await fsp.mkdir(directoryPath, { recursive: true });
      },
      async createDirectory(directoryPath) {
        await fsp.mkdir(directoryPath);
      },
      async openExclusive(filePath) {
        const handle = await fsp.open(filePath, 'wx');
        return {
          async write(bytes, offset, length, position) {
            const result = await handle.write(bytes, offset, length, position);
            return { bytesWritten: result.bytesWritten };
          },
          async close() {
            await handle.close();
          },
        };
      },
      async rename(sourcePath, destinationPath) {
        await fsp.rename(sourcePath, destinationPath);
      },
      async removeFile(filePath) {
        await fsp.unlink(filePath);
      },
      async removeDirectory(directoryPath) {
        await fsp.rm(directoryPath, { recursive: true, force: true });
      },
      async openReadOnly(filePath) {
        readOpenCount += 1;
        const handle = await fsp.open(filePath, 'r');
        return {
          async read(buffer, offset, length, position) {
            const result = await handle.read(buffer, offset, length, position);
            return { bytesRead: result.bytesRead };
          },
          async close() {
            await handle.close();
          },
        };
      },
    };
    const port = createFileCommandOutputArtifactPort({ storageRoot, operations });
    const opened = await port.open({ owner, mode: 'pipe' });
    expect(opened.status).toBe('opened');
    if (opened.status !== 'opened') return;

    const targets = await opened.writer.prepareDirectPipeWriteTargets?.();
    expect(targets).toBeDefined();
    if (!targets || !opened.writer.observeDirectPipeInlineChunk || !opened.writer.finalizeDirectPipeWrite) {
      throw new Error('expected direct pipe write methods');
    }

    const payload = new TextEncoder().encode('hello\n');
    await fsp.writeFile(targets.stdoutPath, payload);
    opened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stdout',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes: payload,
    });

    let verificationResult: { stdoutTextComplete: boolean; stderrTextComplete: boolean } | undefined;
    const finalized = await opened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: payload.byteLength,
          persistedBytes: payload.byteLength,
          sha256: sha256(payload),
        },
      },
      stderr: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: 0,
          persistedBytes: 0,
          sha256: sha256(new Uint8Array(0)),
        },
      },
      onBeforePublishManifest(verification) {
        verificationResult = verification;
      },
    });

    expect(readOpenCount).toBe(0);
    expect(verificationResult).toEqual({
      stdoutTextComplete: true,
      stderrTextComplete: true,
    });
    expect(finalized.status).toBe('manifest_persisted');
    if (finalized.status !== 'manifest_persisted' || finalized.manifest.mode !== 'pipe') return;
    expect(finalized.manifest.stdout).toEqual({
      status: 'complete',
      source_completion: 'complete',
      observed_bytes: payload.byteLength,
      persisted_bytes: payload.byteLength,
      last_persisted_offset: payload.byteLength,
      sha256: sha256(payload),
    });
    const persistedManifest = parseCommandOutputArtifactManifest(
      JSON.parse(await fsp.readFile(path.join(executionDirectory(storageRoot, owner), 'manifest.json'), 'utf8')) as unknown,
    );
    expect(persistedManifest).toEqual(finalized.manifest);
  });

  it('溢写尾部单趟顺读校验 SHA-256 并向 onSpilledChunk 投递精确尾部字节', async () => {
    const storageRoot = await createStorageRoot();
    const owner = createOwner('spilled-tail');
    const port = createFileCommandOutputArtifactPort({ storageRoot });
    const opened = await port.open({ owner, mode: 'pipe' });
    expect(opened.status).toBe('opened');
    if (opened.status !== 'opened') return;

    const targets = await opened.writer.prepareDirectPipeWriteTargets?.();
    if (!targets || !opened.writer.observeDirectPipeInlineChunk || !opened.writer.finalizeDirectPipeWrite) {
      throw new Error('expected direct pipe write methods');
    }

    const inlinePart = Buffer.alloc(64 * 1024, 0x41);
    const spilledPart = Buffer.alloc(192 * 1024, 0x42);
    const fullBytes = Buffer.concat([inlinePart, spilledPart]);
    await fsp.writeFile(targets.stdoutPath, fullBytes);
    opened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stdout',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes: inlinePart,
    });

    const spilledChunks: Uint8Array[] = [];
    const finalized = await opened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: fullBytes.byteLength,
          persistedBytes: fullBytes.byteLength,
          sha256: sha256(fullBytes),
        },
        onSpilledChunk(chunk) {
          spilledChunks.push(chunk);
        },
      },
      stderr: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: 0,
          persistedBytes: 0,
          sha256: sha256(new Uint8Array(0)),
        },
      },
    });

    expect(finalized.status).toBe('manifest_persisted');
    if (finalized.status !== 'manifest_persisted' || finalized.manifest.mode !== 'pipe') return;
    expect(finalized.manifest.stdout).toEqual({
      status: 'complete',
      source_completion: 'complete',
      observed_bytes: fullBytes.byteLength,
      persisted_bytes: fullBytes.byteLength,
      last_persisted_offset: fullBytes.byteLength,
      sha256: sha256(fullBytes),
    });
    expect(Buffer.concat(spilledChunks)).toEqual(spilledPart);
  });

  it('SHA-256 失配、盘面截断与符号链接替换均 fail-closed 标记 incomplete', async () => {
    const storageRoot = await createStorageRoot();
    const port = createFileCommandOutputArtifactPort({ storageRoot, now: () => 500 });

    // 1. SHA-256 失配（含小输出与溢写尾部）
    const mismatchOwner = createOwner('sha-mismatch');
    const mismatchOpened = await port.open({ owner: mismatchOwner, mode: 'pipe' });
    expect(mismatchOpened.status).toBe('opened');
    if (mismatchOpened.status !== 'opened') return;
    const mismatchTargets = await mismatchOpened.writer.prepareDirectPipeWriteTargets?.();
    if (
      !mismatchTargets
      || !mismatchOpened.writer.observeDirectPipeInlineChunk
      || !mismatchOpened.writer.finalizeDirectPipeWrite
    ) {
      throw new Error('expected direct pipe write methods');
    }
    const bytes = new TextEncoder().encode('real-content');
    await fsp.writeFile(mismatchTargets.stdoutPath, bytes);
    mismatchOpened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stdout',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes,
    });
    let mismatchVerification: { stdoutTextComplete: boolean; stderrTextComplete: boolean } | undefined;
    const mismatchFinalized = await mismatchOpened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: bytes.byteLength,
          persistedBytes: bytes.byteLength,
          sha256: '0'.repeat(64),
        },
      },
      stderr: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: 0,
          persistedBytes: 0,
          sha256: sha256(new Uint8Array(0)),
        },
      },
      onBeforePublishManifest(v) {
        mismatchVerification = v;
      },
    });
    expect(mismatchVerification).toEqual({ stdoutTextComplete: false, stderrTextComplete: true });
    expect(mismatchFinalized.status).toBe('manifest_persisted');
    if (mismatchFinalized.manifest.mode !== 'pipe') return;
    expect(mismatchFinalized.manifest.stdout).toMatchObject({
      status: 'incomplete',
      persisted_bytes: 0,
      first_error: { code: 'io_failure', stage: 'finalize', last_persisted_offset: 0 },
    });

    // 2. 盘面截断（runner 声称落盘 12 B，但盘面仅 4 B）
    const truncatedOwner = createOwner('truncated');
    const truncatedOpened = await port.open({ owner: truncatedOwner, mode: 'pipe' });
    expect(truncatedOpened.status).toBe('opened');
    if (truncatedOpened.status !== 'opened') return;
    const truncatedTargets = await truncatedOpened.writer.prepareDirectPipeWriteTargets?.();
    if (
      !truncatedTargets
      || !truncatedOpened.writer.observeDirectPipeInlineChunk
      || !truncatedOpened.writer.finalizeDirectPipeWrite
    ) {
      throw new Error('expected direct pipe write methods');
    }
    await fsp.writeFile(truncatedTargets.stdoutPath, bytes.subarray(0, 4));
    truncatedOpened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stdout',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes,
    });
    const truncatedFinalized = await truncatedOpened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: bytes.byteLength,
          persistedBytes: bytes.byteLength,
          sha256: sha256(bytes),
        },
      },
      stderr: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: 0,
          persistedBytes: 0,
          sha256: sha256(new Uint8Array(0)),
        },
      },
    });
    if (truncatedFinalized.manifest.mode !== 'pipe') return;
    expect(truncatedFinalized.manifest.stdout).toMatchObject({
      status: 'incomplete',
      persisted_bytes: 0,
      first_error: { code: 'io_failure', stage: 'finalize' },
    });

    // 3. 符号链接替换拒绝
    const symlinkOwner = createOwner('symlink');
    const symlinkOpened = await port.open({ owner: symlinkOwner, mode: 'pipe' });
    expect(symlinkOpened.status).toBe('opened');
    if (symlinkOpened.status !== 'opened') return;
    const symlinkTargets = await symlinkOpened.writer.prepareDirectPipeWriteTargets?.();
    if (!symlinkTargets || !symlinkOpened.writer.finalizeDirectPipeWrite) {
      throw new Error('expected direct pipe write methods');
    }
    const decoyPath = path.join(storageRoot, 'decoy.bin');
    await fsp.writeFile(decoyPath, bytes);
    await fsp.unlink(symlinkTargets.stdoutPath);
    await fsp.symlink(decoyPath, symlinkTargets.stdoutPath);
    const symlinkFinalized = await symlinkOpened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: bytes.byteLength,
          persistedBytes: bytes.byteLength,
          sha256: sha256(bytes),
        },
      },
      stderr: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'persisted',
          observedBytes: 0,
          persistedBytes: 0,
          sha256: sha256(new Uint8Array(0)),
        },
      },
    });
    if (symlinkFinalized.manifest.mode !== 'pipe') return;
    expect(symlinkFinalized.manifest.stdout).toMatchObject({
      status: 'incomplete',
      persisted_bytes: 0,
      first_error: { code: 'path_unavailable', stage: 'finalize' },
    });
  });

  it('runner 报告存储失败（ENOSPC）时诚实采纳已落盘前缀并记录分类错误', async () => {
    const storageRoot = await createStorageRoot();
    const owner = createOwner('enospc');
    const port = createFileCommandOutputArtifactPort({ storageRoot });
    const opened = await port.open({ owner, mode: 'pipe' });
    expect(opened.status).toBe('opened');
    if (opened.status !== 'opened') return;

    const targets = await opened.writer.prepareDirectPipeWriteTargets?.();
    if (!targets || !opened.writer.observeDirectPipeInlineChunk || !opened.writer.finalizeDirectPipeWrite) {
      throw new Error('expected direct pipe write methods');
    }

    const inlineBytes = Buffer.alloc(32 * 1024, 0x61);
    const persistedTail = Buffer.alloc(64 * 1024, 0x62);
    const persistedAll = Buffer.concat([inlineBytes, persistedTail]);
    await fsp.writeFile(targets.stdoutPath, persistedAll);
    opened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stdout',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes: inlineBytes,
    });

    const stderrInline = new TextEncoder().encode('tiny-err');
    opened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stderr',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes: stderrInline,
    });

    const spilled: Uint8Array[] = [];
    let verification: { stdoutTextComplete: boolean; stderrTextComplete: boolean } | undefined;
    const finalized = await opened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'failed',
          observedBytes: persistedAll.byteLength + 100_000,
          persistedBytes: persistedAll.byteLength,
          failure: {
            code: 'storage_full',
            stage: 'append',
            occurred_at_ms: 850,
            last_persisted_offset: persistedAll.byteLength,
          },
        },
        onSpilledChunk(chunk) {
          spilled.push(chunk);
        },
      },
      stderr: {
        sourceCompletion: 'complete',
        runnerReport: {
          status: 'failed',
          observedBytes: stderrInline.byteLength,
          persistedBytes: 0,
          failure: {
            code: 'storage_full',
            stage: 'open',
            occurred_at_ms: 860,
            last_persisted_offset: 0,
          },
        },
      },
      onBeforePublishManifest(v) {
        verification = v;
      },
    });

    expect(Buffer.concat(spilled)).toEqual(persistedTail);
    // stdout 丢失了未落盘的 100_000 B；stderr 虽未写盘但全部字节已通过 inline 到达文本层。
    expect(verification).toEqual({
      stdoutTextComplete: false,
      stderrTextComplete: true,
    });
    expect(finalized.status).toBe('manifest_persisted');
    if (finalized.manifest.mode !== 'pipe') return;
    expect(finalized.manifest.stdout).toEqual({
      status: 'incomplete',
      source_completion: 'complete',
      observed_bytes: persistedAll.byteLength + 100_000,
      persisted_bytes: persistedAll.byteLength,
      last_persisted_offset: persistedAll.byteLength,
      first_error: {
        code: 'storage_full',
        stage: 'append',
        occurred_at_ms: 850,
        last_persisted_offset: persistedAll.byteLength,
      },
    });
    expect(finalized.manifest.stderr).toEqual({
      status: 'incomplete',
      source_completion: 'complete',
      observed_bytes: stderrInline.byteLength,
      persisted_bytes: 0,
      last_persisted_offset: 0,
      first_error: {
        code: 'storage_full',
        stage: 'open',
        occurred_at_ms: 860,
        last_persisted_offset: 0,
      },
    });
  });

  it('runtime_lost 失联崩溃恢复：从磁盘采纳溢写前缀，并兜底落盘尚未刷盘的 inline 字节', async () => {
    const storageRoot = await createStorageRoot();
    const owner = createOwner('crash-recovery');
    const port = createFileCommandOutputArtifactPort({ storageRoot });
    const opened = await port.open({ owner, mode: 'pipe' });
    expect(opened.status).toBe('opened');
    if (opened.status !== 'opened') return;

    const targets = await opened.writer.prepareDirectPipeWriteTargets?.();
    if (!targets || !opened.writer.observeDirectPipeInlineChunk || !opened.writer.finalizeDirectPipeWrite) {
      throw new Error('expected direct pipe write methods');
    }

    // stdout 模拟突发途中被 SIGKILL：inline 64 KiB + 磁盘已刷盘 150 KiB。
    const stdoutInline = Buffer.alloc(64 * 1024, 0x58);
    const stdoutFlushedTail = Buffer.alloc(86 * 1024, 0x59);
    const stdoutOnDisk = Buffer.concat([stdoutInline, stdoutFlushedTail]);
    await fsp.writeFile(targets.stdoutPath, stdoutOnDisk);
    opened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stdout',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes: stdoutInline,
    });

    // stderr 模拟刚发完 inline 便被 SIGKILL（磁盘仍是 0 B），由宿主兜底写回。
    const stderrInline = new TextEncoder().encode('before-sigkill');
    opened.writer.observeDirectPipeInlineChunk({
      mode: 'pipe',
      channel: 'stderr',
      sequence: CommandOutputSequenceSchema.parse(0),
      bytes: stderrInline,
    });

    const spilledStdout: Uint8Array[] = [];
    const finalized = await opened.writer.finalizeDirectPipeWrite({
      sealedAtMs: 1_000,
      retentionUntilMs: 2_000,
      stdout: {
        sourceCompletion: 'interrupted',
        onSpilledChunk(chunk) {
          spilledStdout.push(chunk);
        },
      },
      stderr: {
        sourceCompletion: 'interrupted',
      },
    });

    expect(finalized.status).toBe('manifest_persisted');
    if (finalized.manifest.mode !== 'pipe') return;
    expect(finalized.manifest.stdout).toEqual({
      status: 'incomplete',
      source_completion: 'interrupted',
      observed_bytes: stdoutOnDisk.byteLength,
      persisted_bytes: stdoutOnDisk.byteLength,
      last_persisted_offset: stdoutOnDisk.byteLength,
      sha256: sha256(stdoutOnDisk),
    });
    expect(Buffer.concat(spilledStdout)).toEqual(stdoutFlushedTail);
    expect(finalized.manifest.stderr).toEqual({
      status: 'incomplete',
      source_completion: 'interrupted',
      observed_bytes: stderrInline.byteLength,
      persisted_bytes: stderrInline.byteLength,
      last_persisted_offset: stderrInline.byteLength,
      sha256: sha256(stderrInline),
    });
    await expect(fsp.readFile(targets.stderrPath)).resolves.toEqual(Buffer.from(stderrInline));
  });
});
