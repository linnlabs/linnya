import { createHash, randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { sleep } from '@linnya/foundation';
import {
  CommandExecutionIdentitySchema,
  CommandOutputSequenceSchema,
  MAX_COMMAND_OUTPUT_EVENT_BYTES,
  ProcessOutputCursorSchema,
  parseCommandExecutionTerminal,
  parseCommandRunnerEvent,
  type CommandExecutionIdentity,
  type CommandRunnerDirectRawWriteV1,
  type CommandRunnerEventV1,
} from '@app/schemas/commands';
import {
  CommandArtifactInstanceIdSchema,
  type CommandOutputArtifactOwner,
  type CommandOutputArtifactPort,
} from '../../../../../../domains/commands';
import {
  createBoundedPipeCommandOutputObservation,
  createFileCommandOutputArtifactPort,
  type CommandOutputArtifactFileOperations,
} from '../../../../../../infra/adapters/command-runtime/output';
import {
  ToolOutputBlobSourceSchema,
  type ToolOutputTextBlobWriter,
} from '../../../../../../tools/tool_output/definitions/toolOutputBlob';
import {
  createToolOutputTextBlobWriter,
} from '../../../../../../tools/tool_output/orchestration/createToolOutputTextBlobWriter';
import {
  readToolOutputTextWindow,
} from '../../../../../../tools/tool_output/orchestration/readToolOutputTextWindow';
import { createPipeCommandOutputSession } from '../orchestration/createPipeCommandOutputSession';
import { validatePipeCommandRunnerTerminal } from '../functions/validatePipeCommandRunnerTerminal';

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(root => (
    fsp.rm(root, { recursive: true, force: true })
  )));
});

async function createTempRoot(prefix: string): Promise<string> {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function createIdentity(): CommandExecutionIdentity {
  return CommandExecutionIdentitySchema.parse({
    conversation_id: `direct-handoff-conv-${randomUUID()}`,
    agent_run_id: `direct-handoff-run-${randomUUID()}`,
    origin_tool_call_id: `direct-handoff-call-${randomUUID()}`,
    command_execution_id: `command_execution_${randomUUID()}`,
    owner_generation_id: `command_owner_${randomUUID()}`,
    created_at_ms: 100,
  });
}

function createOwner(identity = createIdentity()): CommandOutputArtifactOwner {
  return {
    identity,
    instance_id: CommandArtifactInstanceIdSchema.parse('default'),
  };
}

function started(identity: CommandExecutionIdentity): Extract<
  CommandRunnerEventV1,
  { readonly kind: 'command_runner_started' }
> {
  const event = parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_started',
    identity,
    started_at_ms: 200,
  });
  if (event.kind !== 'command_runner_started') throw new Error('invalid started fixture');
  return event;
}

function outputChunk(input: {
  readonly identity: CommandExecutionIdentity;
  readonly channel: 'stdout' | 'stderr';
  readonly sequence: number;
  readonly bytes: Uint8Array;
}): Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_output' }> {
  const event = parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_output',
    identity: input.identity,
    channel: input.channel,
    sequence: CommandOutputSequenceSchema.parse(input.sequence),
    bytes: input.bytes,
  });
  if (event.kind !== 'command_runner_output') throw new Error('invalid output fixture');
  return event;
}

function directTerminal(input: {
  readonly identity: CommandExecutionIdentity;
  readonly stdoutNextSequence: number;
  readonly stdoutObservedBytes: number;
  readonly stdoutDirectWrite: CommandRunnerDirectRawWriteV1;
  readonly stderrNextSequence?: number;
  readonly stderrObservedBytes?: number;
  readonly stderrDirectWrite?: CommandRunnerDirectRawWriteV1;
  readonly terminationCause?: 'natural_exit' | 'user_cancelled' | 'timed_out' | 'owner_ended';
}): Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_terminal' }> {
  const stderrDirectWrite: CommandRunnerDirectRawWriteV1 = input.stderrDirectWrite ?? {
    status: 'persisted',
    inline_delivered_bytes: 0,
    persisted_bytes: 0,
    sha256: sha256(new Uint8Array(0)),
  };
  const event = parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_terminal',
    terminal: parseCommandExecutionTerminal({
      protocol_version: 1,
      kind: 'command_execution_terminal',
      identity: input.identity,
      settled_at_ms: 300,
      outcome: 'execution_ended',
      termination_cause: input.terminationCause ?? 'natural_exit',
      process_exit: { status: 'observed', exit_code: 0, signal: null },
      output_drain: { status: 'complete' },
      tree_cleanup: { status: 'not_required' },
      resource_release: { status: 'succeeded' },
    }),
    output_sources: {
      mode: 'pipe',
      stdout: {
        source_completion: 'complete',
        next_sequence: input.stdoutNextSequence,
        observed_bytes: input.stdoutObservedBytes,
        direct_raw_write: input.stdoutDirectWrite,
      },
      stderr: {
        source_completion: 'complete',
        next_sequence: input.stderrNextSequence ?? 0,
        observed_bytes: input.stderrObservedBytes ?? 0,
        direct_raw_write: stderrDirectWrite,
      },
    },
  });
  if (event.kind !== 'command_runner_terminal') throw new Error('invalid terminal fixture');
  return event;
}

function rawProgress(input: {
  readonly identity: CommandExecutionIdentity;
  readonly channel: 'stdout' | 'stderr';
  readonly persistedBytes: number;
}): Extract<CommandRunnerEventV1, { readonly kind: 'command_runner_raw_progress' }> {
  const event = parseCommandRunnerEvent({
    protocol_version: 1,
    kind: 'command_runner_raw_progress',
    identity: input.identity,
    channel: input.channel,
    persisted_bytes: input.persistedBytes,
  });
  if (event.kind !== 'command_runner_raw_progress') throw new Error('invalid raw progress fixture');
  return event;
}

function createRealTextWriterFactory(
  blobsRoot: string,
  owner: CommandOutputArtifactOwner,
): (channel: 'stdout' | 'stderr') => Promise<ToolOutputTextBlobWriter> {
  return async channel => createToolOutputTextBlobWriter({
    blobsDirectory: path.join(blobsRoot, channel),
    source: ToolOutputBlobSourceSchema.parse({
      kind: 'tool_output_text',
      conversation_id: owner.identity.conversation_id,
      instance_id: owner.instance_id,
      tool_name: `shell.${channel}`,
    }),
  });
}

describe('pipe command direct-raw handoff and backpressured text projection', () => {
  it('16 MiB UTF-8 突发溢写：零 sink_overloaded、raw 与 tool_output:// 均 100% 完整且首尾可读', async () => {
    const rawRoot = await createTempRoot('linnya-direct-16m-raw-');
    const blobsRoot = await createTempRoot('linnya-direct-16m-blobs-');
    const owner = createOwner();
    const session = await createPipeCommandOutputSession({
      owner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 20_000 },
        agentTextProjectionLimits: {
          maxCharactersPerStream: 4_000,
          maxLinesPerStream: 200,
        },
        openWriter: createRealTextWriterFactory(blobsRoot, owner),
      },
    });

    const targets = session.directRawOutputTargets;
    expect(targets).toBeDefined();
    if (!targets) return;

    // 构造超过 16 MiB 的编号 UTF-8 行（含中文与 4 字节 emoji）。
    const lineCount = 260_000;
    const lines: string[] = [];
    for (let index = 1; index <= lineCount; index += 1) {
      lines.push(`L${String(index).padStart(6, '0')} 中文输出🚀 payload-0123456789abcdef0123456789abcdef\n`);
    }
    const fullText = lines.join('');
    const fullBytes = Buffer.from(fullText, 'utf8');
    expect(fullBytes.byteLength).toBeGreaterThan(16 * 1024 * 1024);

    // 模拟 runner 直写全部 16 MiB+ 到 stdout.bin，仅 inline 交付前 256 KiB。
    await fsp.writeFile(targets.stdoutPath, fullBytes);
    expect(session.acceptStarted(started(owner.identity))).toEqual({ status: 'accepted' });

    const inlineLimit = 256 * 1024;
    let sequence = 0;
    let offset = 0;
    while (offset < inlineLimit) {
      const end = Math.min(offset + MAX_COMMAND_OUTPUT_EVENT_BYTES, inlineLimit);
      expect(session.acceptOutput(outputChunk({
        identity: owner.identity,
        channel: 'stdout',
        sequence,
        bytes: fullBytes.subarray(offset, end),
      }))).toEqual({ status: 'accepted' });
      sequence += 1;
      offset = end;
    }

    const expectedSha256 = sha256(fullBytes);
    const settlement = await session.settleRunnerTerminal({
      event: directTerminal({
        identity: owner.identity,
        stdoutNextSequence: sequence,
        stdoutObservedBytes: fullBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: inlineLimit,
          persisted_bytes: fullBytes.byteLength,
          sha256: expectedSha256,
        },
      }),
      sealedAtMs: 500,
    });

    expect(settlement.protocolFailure).toBeUndefined();
    expect(settlement.terminal.outcome).toBe('execution_ended');
    expect(settlement.artifact.status).toBe('manifest_persisted');
    if (settlement.artifact.status !== 'manifest_persisted' || settlement.artifact.manifest.mode !== 'pipe') {
      throw new Error('expected persisted pipe manifest');
    }
    expect(settlement.artifact.manifest.stdout).toEqual({
      status: 'complete',
      source_completion: 'complete',
      observed_bytes: fullBytes.byteLength,
      persisted_bytes: fullBytes.byteLength,
      last_persisted_offset: fullBytes.byteLength,
      sha256: expectedSha256,
    });

    const stdoutBlob = settlement.text.streams.stdout.blob;
    expect(stdoutBlob.status).toBe('published');
    if (stdoutBlob.status !== 'published') throw new Error('expected published stdout blob');
    expect(stdoutBlob.completeness).toBe('complete');
    expect(stdoutBlob.persistedCharacters).toBe(fullText.length);
    expect(stdoutBlob.persistedLines).toBe(lineCount + 1);

    // 通过真实 readToolOutputTextWindow 验证首行与末行均可精确续读。
    const firstLine = lines[0];
    const lastLine = lines[lineCount - 1];
    if (!firstLine || !lastLine) throw new Error('expected generated lines');
    const blobDirectory = path.dirname(stdoutBlob.blob.filePath);
    const firstWindow = await readToolOutputTextWindow({
      blobDirectory,
      blobId: stdoutBlob.blob.blobId,
      conversationId: owner.identity.conversation_id,
      instanceId: owner.instance_id,
      args: { offset: 0, limit: firstLine.length },
    });
    expect(firstWindow.windowText).toBe(firstLine);

    const lastWindow = await readToolOutputTextWindow({
      blobDirectory,
      blobId: stdoutBlob.blob.blobId,
      conversationId: owner.identity.conversation_id,
      instanceId: owner.instance_id,
      args: { offset: fullText.length - lastLine.length, limit: lastLine.length },
    });
    expect(lastWindow.windowText).toBe(lastLine);
    expect(settlement.text.agentPreview.stdout.status).toBe('truncated');
    if (settlement.text.agentPreview.stdout.status === 'truncated') {
      expect(settlement.text.agentPreview.stdout.head.startsWith(firstLine)).toBe(true);
      expect(settlement.text.agentPreview.stdout.tail.endsWith(lastLine)).toBe(true);
    }
  }, 30_000);

  it('UTF-8 多字节中文与 4 字节 emoji 跨 inline->spill 边界无缝解码，零替换字符', async () => {
    const rawRoot = await createTempRoot('linnya-direct-utf8-raw-');
    const blobsRoot = await createTempRoot('linnya-direct-utf8-blobs-');
    const owner = createOwner();
    const session = await createPipeCommandOutputSession({
      owner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: {
          maxCharactersPerStream: 2_000,
          maxLinesPerStream: 200,
        },
        openWriter: createRealTextWriterFactory(blobsRoot, owner),
      },
    });
    const targets = session.directRawOutputTargets;
    if (!targets) throw new Error('expected direct targets');

    const text = 'prefix-中文-🚀-tail\n';
    const fullBytes = Buffer.from(text, 'utf8');
    // 故意切在 '中'(e4 b8 ad) 的前 2 字节之后，让第 3 字节与 '🚀' 落入溢写尾部。
    const splitAt = Buffer.from('prefix-', 'utf8').byteLength + 2;
    await fsp.writeFile(targets.stdoutPath, fullBytes);
    session.acceptStarted(started(owner.identity));
    session.acceptOutput(outputChunk({
      identity: owner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: fullBytes.subarray(0, splitAt),
    }));

    const settlement = await session.settleRunnerTerminal({
      event: directTerminal({
        identity: owner.identity,
        stdoutNextSequence: 1,
        stdoutObservedBytes: fullBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: splitAt,
          persisted_bytes: fullBytes.byteLength,
          sha256: sha256(fullBytes),
        },
      }),
      sealedAtMs: 400,
    });

    expect(settlement.text.agentPreview.stdout).toMatchObject({
      status: 'complete',
      text,
    });
    expect(settlement.text.streams.stdout.blob.status).toBe('published');
    if (settlement.text.streams.stdout.blob.status !== 'published') return;
    expect(settlement.text.streams.stdout.blob.completeness).toBe('complete');
    const window = await readToolOutputTextWindow({
      blobDirectory: path.dirname(settlement.text.streams.stdout.blob.blob.filePath),
      blobId: settlement.text.streams.stdout.blob.blob.blobId,
      conversationId: owner.identity.conversation_id,
      instanceId: owner.instance_id,
      args: { offset: 0, limit: text.length },
    });
    expect(window.windowText).toBe(text);
    expect(window.windowText).not.toContain('\uFFFD');
  });

  it('inline 阶段因受限队列触发过载时，从盘面 0 偏移背压回放重建 100% 完整文本且不重复 observation', async () => {
    const rawRoot = await createTempRoot('linnya-direct-replay-raw-');
    const blobsRoot = await createTempRoot('linnya-direct-replay-blobs-');
    const owner = createOwner();
    const realFactory = createRealTextWriterFactory(blobsRoot, owner);
    let releaseFirstAppend: (() => void) | undefined;
    let firstAppendBlocked = false;
    const session = await createPipeCommandOutputSession({
      owner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: {
          maxCharactersPerStream: 2_000,
          maxLinesPerStream: 200,
        },
        limits: {
          maxPendingEvents: 1,
          maxPendingCharacters: 8,
        },
        openWriter: async channel => {
          const writer = await realFactory(channel);
          if (channel !== 'stdout' || firstAppendBlocked) return writer;
          firstAppendBlocked = true;
          return {
            async append(text) {
              await new Promise<void>(resolve => { releaseFirstAppend = resolve; });
              await writer.append(text);
            },
            finalize: () => writer.finalize(),
            finalizeCommittedPrefix: () => writer.finalizeCommittedPrefix(),
            abort: () => writer.abort(),
          };
        },
      },
    });
    const targets = session.directRawOutputTargets;
    if (!targets) throw new Error('expected direct targets');

    const fullText = 'line1\nline2-overflow\nline3-spilled\n';
    const fullBytes = Buffer.from(fullText, 'utf8');
    const inlineEnd = Buffer.from('line1\nline2-overflow\n', 'utf8').byteLength;
    await fsp.writeFile(targets.stdoutPath, fullBytes);
    session.acceptStarted(started(owner.identity));
    session.acceptOutput(outputChunk({
      identity: owner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: fullBytes.subarray(0, 6),
    }));
    // 第二块超 maxPendingCharacters=8 且第一块未完成 -> 触发 inline sink overload。
    session.acceptOutput(outputChunk({
      identity: owner.identity,
      channel: 'stdout',
      sequence: 1,
      bytes: fullBytes.subarray(6, inlineEnd),
    }));

    const settlePromise = session.settleRunnerTerminal({
      event: directTerminal({
        identity: owner.identity,
        stdoutNextSequence: 2,
        stdoutObservedBytes: fullBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: inlineEnd,
          persisted_bytes: fullBytes.byteLength,
          sha256: sha256(fullBytes),
        },
      }),
      sealedAtMs: 500,
    });
    await sleep(10);
    releaseFirstAppend?.();
    const settlement = await settlePromise;

    expect(settlement.text.streams.stdout.blob.status).toBe('published');
    if (settlement.text.streams.stdout.blob.status !== 'published') return;
    expect(settlement.text.streams.stdout.blob.completeness).toBe('complete');
    expect(settlement.text.agentPreview.stdout).toMatchObject({
      status: 'complete',
      text: fullText,
    });
    const observed = session.observation.read(ProcessOutputCursorSchema.parse(0));
    expect(observed).toMatchObject({
      status: 'observed',
      observation: { stdout: fullText, outputPhase: 'closed' },
    });
    const window = await readToolOutputTextWindow({
      blobDirectory: path.dirname(settlement.text.streams.stdout.blob.blob.filePath),
      blobId: settlement.text.streams.stdout.blob.blob.blobId,
      conversationId: owner.identity.conversation_id,
      instanceId: owner.instance_id,
      args: { offset: 0, limit: fullText.length },
    });
    expect(window.windowText).toBe(fullText);
  });

  it('runner 直写 ENOSPC、失联崩溃前缀恢复、SHA-256 失配与未请求直写校验', async () => {
    // 1. runner 存储失败（ENOSPC）采纳前缀并同步文本
    const enospcRawRoot = await createTempRoot('linnya-direct-enospc-raw-');
    const enospcBlobsRoot = await createTempRoot('linnya-direct-enospc-blobs-');
    const enospcOwner = createOwner();
    const enospcSession = await createPipeCommandOutputSession({
      owner: enospcOwner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: enospcRawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(enospcBlobsRoot, enospcOwner),
      },
    });
    const enospcTargets = enospcSession.directRawOutputTargets;
    if (!enospcTargets) throw new Error('expected direct targets for enospc');
    const persistedText = 'inline-part\nspilled-prefix-before-enospc\n';
    const persistedBytes = Buffer.from(persistedText, 'utf8');
    const inlineBytes = Buffer.from('inline-part\n', 'utf8');
    await fsp.writeFile(enospcTargets.stdoutPath, persistedBytes);
    enospcSession.acceptStarted(started(enospcOwner.identity));
    enospcSession.acceptOutput(outputChunk({
      identity: enospcOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: inlineBytes,
    }));
    const enospcSettlement = await enospcSession.settleRunnerTerminal({
      event: directTerminal({
        identity: enospcOwner.identity,
        stdoutNextSequence: 1,
        stdoutObservedBytes: persistedBytes.byteLength + 50_000,
        stdoutDirectWrite: {
          status: 'failed',
          inline_delivered_bytes: inlineBytes.byteLength,
          persisted_bytes: persistedBytes.byteLength,
          failure: {
            code: 'storage_full',
            stage: 'append',
            occurred_at_ms: 280,
            last_persisted_offset: persistedBytes.byteLength,
          },
        },
      }),
      sealedAtMs: 500,
    });
    expect(enospcSettlement.artifact).toMatchObject({
      status: 'manifest_persisted',
      manifest: {
        stdout: {
          status: 'incomplete',
          persisted_bytes: persistedBytes.byteLength,
          first_error: { code: 'storage_full', last_persisted_offset: persistedBytes.byteLength },
        },
      },
    });
    expect(enospcSettlement.text.streams.stdout.blob).toMatchObject({
      status: 'published',
      completeness: 'incomplete',
      persistedCharacters: persistedText.length,
    });

    // 2. runner 失联崩溃（settleRuntimeLoss）从磁盘恢复 512 KiB 溢写前缀
    const crashRawRoot = await createTempRoot('linnya-direct-crash-raw-');
    const crashBlobsRoot = await createTempRoot('linnya-direct-crash-blobs-');
    const crashOwner = createOwner();
    const crashSession = await createPipeCommandOutputSession({
      owner: crashOwner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: crashRawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(crashBlobsRoot, crashOwner),
      },
    });
    const crashTargets = crashSession.directRawOutputTargets;
    if (!crashTargets) throw new Error('expected direct targets for crash');
    const crashText = `${'row-prefix-0123456789\n'.repeat(24_000)}final-flushed-line\n`;
    const crashBytes = Buffer.from(crashText, 'utf8');
    const crashInlineLen = 64 * 1024;
    await fsp.writeFile(crashTargets.stdoutPath, crashBytes);
    crashSession.acceptStarted(started(crashOwner.identity));
    crashSession.acceptOutput(outputChunk({
      identity: crashOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: crashBytes.subarray(0, crashInlineLen),
    }));
    const crashSettlement = await crashSession.settleRuntimeLoss({
      settledAtMs: 600,
      resourceRelease: 'succeeded',
    });
    expect(crashSettlement.terminal).toMatchObject({
      outcome: 'runtime_failure',
      failure: { code: 'runtime_lost' },
    });
    expect(crashSettlement.artifact).toMatchObject({
      status: 'manifest_persisted',
      manifest: {
        stdout: {
          status: 'incomplete',
          source_completion: 'interrupted',
          observed_bytes: crashBytes.byteLength,
          persisted_bytes: crashBytes.byteLength,
          sha256: sha256(crashBytes),
        },
      },
    });
    expect(crashSettlement.text.streams.stdout.blob).toMatchObject({
      status: 'published',
      completeness: 'incomplete',
    });
    if (crashSettlement.text.streams.stdout.blob.status === 'published') {
      // runtime_lost 收口对剩余文本投影应用有界预算（inline 64 KiB + 剩余上限 256 KiB），避免大盘面阻塞。
      expect(crashSettlement.text.streams.stdout.blob.persistedCharacters)
        .toBeLessThanOrEqual(crashInlineLen + 256 * 1024);
      expect(crashSettlement.text.streams.stdout.blob.persistedCharacters)
        .toBeGreaterThanOrEqual(crashInlineLen + 200 * 1024);
    }

    // 3. SHA-256 失配：raw 标 incomplete 且文本层降为 incomplete（不可冒充完整）
    const mismatchRawRoot = await createTempRoot('linnya-direct-sha-mismatch-raw-');
    const mismatchBlobsRoot = await createTempRoot('linnya-direct-sha-mismatch-blobs-');
    const mismatchOwner = createOwner();
    const mismatchSession = await createPipeCommandOutputSession({
      owner: mismatchOwner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: mismatchRawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 4_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(mismatchBlobsRoot, mismatchOwner),
      },
    });
    const mismatchTargets = mismatchSession.directRawOutputTargets;
    if (!mismatchTargets) throw new Error('expected direct targets for sha mismatch');
    const mismatchBytes = Buffer.from('tampered-or-corrupt\n', 'utf8');
    await fsp.writeFile(mismatchTargets.stdoutPath, mismatchBytes);
    mismatchSession.acceptStarted(started(mismatchOwner.identity));
    mismatchSession.acceptOutput(outputChunk({
      identity: mismatchOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: mismatchBytes,
    }));
    const mismatchSettlement = await mismatchSession.settleRunnerTerminal({
      event: directTerminal({
        identity: mismatchOwner.identity,
        stdoutNextSequence: 1,
        stdoutObservedBytes: mismatchBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: mismatchBytes.byteLength,
          persisted_bytes: mismatchBytes.byteLength,
          sha256: 'f'.repeat(64),
        },
      }),
      sealedAtMs: 650,
    });
    expect(mismatchSettlement.artifact).toMatchObject({
      status: 'manifest_persisted',
      manifest: {
        stdout: {
          status: 'incomplete',
          persisted_bytes: 0,
          first_error: { code: 'io_failure', stage: 'finalize' },
        },
      },
    });
    expect(mismatchSettlement.text.streams.stdout).toMatchObject({
      sourceCompletion: 'interrupted',
      blob: { status: 'published', completeness: 'incomplete' },
    });

    // 4. validatePipeCommandRunnerTerminal 拒绝未启用直写时的 direct_raw_write 与 inline 字节不符
    const validIdentity = createIdentity();
    const directEvent = directTerminal({
      identity: validIdentity,
      stdoutNextSequence: 1,
      stdoutObservedBytes: 1_000,
      stdoutDirectWrite: {
        status: 'persisted',
        inline_delivered_bytes: 100,
        persisted_bytes: 1_000,
        sha256: 'a'.repeat(64),
      },
    });
    expect(validatePipeCommandRunnerTerminal({
      expectedIdentity: validIdentity,
      sourceStarted: true,
      stdout: { nextSequence: 1, receivedBytes: 100 },
      stderr: { nextSequence: 0, receivedBytes: 0 },
      event: directEvent,
      directRawActive: false,
    })).toEqual({
      status: 'protocol_failure',
      failure: { code: 'terminal_source_mismatch', channel: 'stdout' },
    });
    expect(validatePipeCommandRunnerTerminal({
      expectedIdentity: validIdentity,
      sourceStarted: true,
      stdout: { nextSequence: 1, receivedBytes: 99 },
      stderr: { nextSequence: 0, receivedBytes: 0 },
      event: directEvent,
      directRawActive: true,
    })).toEqual({
      status: 'protocol_failure',
      failure: { code: 'terminal_source_mismatch', channel: 'stdout' },
    });
    expect(validatePipeCommandRunnerTerminal({
      expectedIdentity: validIdentity,
      sourceStarted: true,
      stdout: { nextSequence: 1, receivedBytes: 100 },
      stderr: { nextSequence: 0, receivedBytes: 0 },
      event: directEvent,
      directRawActive: true,
    })).toEqual({ status: 'accepted' });
  });

  it('小输出零读盘与不支持直写的自定义 CommandOutputArtifactPort 回退兼容', async () => {
    const rawRoot = await createTempRoot('linnya-direct-small-raw-');
    const blobsRoot = await createTempRoot('linnya-direct-small-blobs-');
    const owner = createOwner();
    let readOpenCalls = 0;
    const operations: CommandOutputArtifactFileOperations = {
      ensureDirectory: dir => fsp.mkdir(dir, { recursive: true }).then(() => undefined),
      createDirectory: dir => fsp.mkdir(dir).then(() => undefined),
      async openExclusive(filePath) {
        const handle = await fsp.open(filePath, 'wx');
        return {
          write: (bytes, offset, length, position) => handle.write(bytes, offset, length, position),
          close: () => handle.close(),
        };
      },
      rename: (src, dst) => fsp.rename(src, dst),
      removeFile: filePath => fsp.unlink(filePath),
      removeDirectory: dir => fsp.rm(dir, { recursive: true, force: true }),
      async openReadOnly(filePath) {
        readOpenCalls += 1;
        const handle = await fsp.open(filePath, 'r');
        return {
          read: (buffer, offset, length, position) => handle.read(buffer, offset, length, position),
          close: () => handle.close(),
        };
      },
    };
    const fastSession = await createPipeCommandOutputSession({
      owner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot, operations }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 4_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(blobsRoot, owner),
      },
    });
    const fastTargets = fastSession.directRawOutputTargets;
    if (!fastTargets) throw new Error('expected direct targets for small fast path');
    const smallBytes = Buffer.from('hello\n', 'utf8');
    await fsp.writeFile(fastTargets.stdoutPath, smallBytes);
    fastSession.acceptStarted(started(owner.identity));
    fastSession.acceptOutput(outputChunk({
      identity: owner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: smallBytes,
    }));
    const fastSettlement = await fastSession.settleRunnerTerminal({
      event: directTerminal({
        identity: owner.identity,
        stdoutNextSequence: 1,
        stdoutObservedBytes: smallBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: smallBytes.byteLength,
          persisted_bytes: smallBytes.byteLength,
          sha256: sha256(smallBytes),
        },
      }),
      sealedAtMs: 500,
    });
    expect(readOpenCalls).toBe(0);
    expect(fastSettlement.artifact.status).toBe('manifest_persisted');
    expect(fastSettlement.text.streams.stdout.blob).toMatchObject({
      status: 'published',
      completeness: 'complete',
    });

    // 启动前丢弃（prelaunch discard）：关闭已预分配直写目录且不产生 manifest
    const discardOwner = createOwner();
    const discardSession = await createPipeCommandOutputSession({
      owner: discardOwner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 4_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(blobsRoot, discardOwner),
      },
    });
    const discardTargets = discardSession.directRawOutputTargets;
    if (!discardTargets) throw new Error('expected direct targets for prelaunch discard');
    const discardSettlement = await discardSession.settleBeforeSourceStart({
      settledAtMs: 550,
      failureCode: 'runtime_unavailable',
    });
    expect(discardSettlement.artifact).toEqual({ status: 'discarded' });
    await expect(fsp.stat(path.dirname(discardTargets.stdoutPath))).rejects.toMatchObject({
      code: 'ENOENT',
    });

    // 自定义无直写能力的 mock CommandOutputArtifactPort 仍无缝回退到 writer.append()
    const appended: Uint8Array[] = [];
    const mockOwner = createOwner();
    const mockPort: CommandOutputArtifactPort = {
      async open() {
        return {
          status: 'opened',
          writer: {
            owner: mockOwner,
            mode: 'pipe',
            append(chunk) {
              appended.push(Uint8Array.from(chunk.bytes));
              return { status: 'accepted' };
            },
            async discardBeforeSourceStart() {
              return { status: 'discarded' };
            },
            async finalize(request) {
              const all = Buffer.concat(appended);
              return {
                status: 'manifest_persisted',
                manifest: {
                  version: 1,
                  owner: mockOwner,
                  sealed_at_ms: request.sealedAtMs,
                  retention_until_ms: request.retentionUntilMs,
                  mode: 'pipe',
                  stdout: {
                    status: 'complete',
                    source_completion: 'complete',
                    observed_bytes: all.byteLength,
                    persisted_bytes: all.byteLength,
                    last_persisted_offset: all.byteLength,
                    sha256: sha256(all),
                  },
                  stderr: {
                    status: 'complete',
                    source_completion: 'complete',
                    observed_bytes: 0,
                    persisted_bytes: 0,
                    last_persisted_offset: 0,
                    sha256: sha256(new Uint8Array(0)),
                  },
                },
              };
            },
          },
        };
      },
    };
    const fallbackSession = await createPipeCommandOutputSession({
      owner: mockOwner,
      artifactPort: mockPort,
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 4_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(blobsRoot, mockOwner),
      },
    });
    expect(fallbackSession.directRawOutputTargets).toBeUndefined();
    const legacyBytes = Buffer.from('legacy-fallback\n', 'utf8');
    fallbackSession.acceptStarted(started(mockOwner.identity));
    fallbackSession.acceptOutput(outputChunk({
      identity: mockOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: legacyBytes,
    }));
    const legacyTerminalEvent = parseCommandRunnerEvent({
      protocol_version: 1,
      kind: 'command_runner_terminal',
      terminal: parseCommandExecutionTerminal({
        protocol_version: 1,
        kind: 'command_execution_terminal',
        identity: mockOwner.identity,
        settled_at_ms: 300,
        outcome: 'execution_ended',
        termination_cause: 'natural_exit',
        process_exit: { status: 'observed', exit_code: 0, signal: null },
        output_drain: { status: 'complete' },
        tree_cleanup: { status: 'not_required' },
        resource_release: { status: 'succeeded' },
      }),
      output_sources: {
        mode: 'pipe',
        stdout: {
          source_completion: 'complete',
          next_sequence: 1,
          observed_bytes: legacyBytes.byteLength,
        },
        stderr: {
          source_completion: 'complete',
          next_sequence: 0,
          observed_bytes: 0,
        },
      },
    });
    if (legacyTerminalEvent.kind !== 'command_runner_terminal') throw new Error('expected terminal');
    const fallbackSettlement = await fallbackSession.settleRunnerTerminal({
      event: legacyTerminalEvent,
      sealedAtMs: 500,
    });
    expect(Buffer.concat(appended)).toEqual(legacyBytes);
    expect(fallbackSettlement.artifact.status).toBe('manifest_persisted');
    expect(fallbackSettlement.text.streams.stdout.blob).toMatchObject({
      status: 'published',
      completeness: 'complete',
    });
  });

  it('运行期渐进尾随（command_runner_raw_progress）：超过 256 KiB 后实时更新 observation 且不阻塞迟到 inline stderr', async () => {
    const rawRoot = await createTempRoot('linnya-direct-live-tail-raw-');
    const blobsRoot = await createTempRoot('linnya-direct-live-tail-blobs-');
    const owner = createOwner();
    const session = await createPipeCommandOutputSession({
      owner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 2_048,
          maxCharacters: 32_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 20_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 8_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(blobsRoot, owner),
      },
    });
    const targets = session.directRawOutputTargets;
    if (!targets) throw new Error('expected direct targets');

    // 构造 120 × ~6 KiB 行（~720 KiB，远超 256 KiB inline 阈值），模拟长运行进程阶段性输出后停顿。
    const lines: string[] = [];
    const pad = 'x'.repeat(6_000);
    for (let index = 1; index <= 120; index += 1) {
      lines.push(`LIVE_LINE_${String(index).padStart(3, '0')}_${pad}\n`);
    }
    const fullText = lines.join('');
    const fullBytes = Buffer.from(fullText, 'utf8');
    const inlineEnd = 256 * 1024;
    const midEnd = 512 * 1024;

    session.acceptStarted(started(owner.identity));
    await fsp.writeFile(targets.stdoutPath, fullBytes.subarray(0, midEnd));
    let seq = 0;
    for (let pos = 0; pos < inlineEnd; pos += MAX_COMMAND_OUTPUT_EVENT_BYTES) {
      const end = Math.min(pos + MAX_COMMAND_OUTPUT_EVENT_BYTES, inlineEnd);
      expect(session.acceptOutput(outputChunk({
        identity: owner.identity,
        channel: 'stdout',
        sequence: seq,
        bytes: fullBytes.subarray(pos, end),
      }))).toEqual({ status: 'accepted' });
      seq += 1;
    }

    // 推送第一批进度并等待 live observation 收到超过 256 KiB 之后的内容。
    expect(session.acceptRawProgress(rawProgress({
      identity: owner.identity,
      channel: 'stdout',
      persistedBytes: midEnd,
    }))).toEqual({ status: 'accepted' });

    // stdout 正在运行期尾随时，stderr 仍可正常接收 inline 输出且互不干扰。
    const stderrBytes = Buffer.from('late-inline-stderr\n', 'utf8');
    await fsp.writeFile(targets.stderrPath, stderrBytes);
    expect(session.acceptOutput(outputChunk({
      identity: owner.identity,
      channel: 'stderr',
      sequence: 0,
      bytes: stderrBytes,
    }))).toEqual({ status: 'accepted' });

    // 写入剩余到第 120 行并发送第二批进度（进程尚未退出）。
    await fsp.writeFile(targets.stdoutPath, fullBytes);
    expect(session.acceptRawProgress(rawProgress({
      identity: owner.identity,
      channel: 'stdout',
      persistedBytes: fullBytes.byteLength,
    }))).toEqual({ status: 'accepted' });

    // 在 terminal 到达前轮询 observation，验证第 120 行已实时可见。
    let sawLine120Live = false;
    let cursor = ProcessOutputCursorSchema.parse(0);
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const observed = await session.observation.waitForChange({
        afterCursor: cursor,
        waitTimeoutMs: 50,
      });
      if (observed.status === 'observed') {
        cursor = observed.observation.nextCursor;
        if (
          observed.observation.mode === 'pipe'
          && observed.observation.stdout.includes('LIVE_LINE_120_')
        ) {
          sawLine120Live = true;
          break;
        }
      }
      await sleep(5);
    }
    expect(sawLine120Live).toBe(true);

    // 拒绝在 raw_progress 之后违约迟到同一流的 inline chunk。
    const dupSession = await createPipeCommandOutputSession({
      owner: createOwner(),
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: rawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 128,
          maxCharacters: 4_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 1_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 2_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(blobsRoot, owner),
      },
    });
    const dupOwner = dupSession.owner;
    dupSession.acceptStarted(started(dupOwner.identity));
    dupSession.acceptOutput(outputChunk({
      identity: dupOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: Buffer.from('abc', 'utf8'),
    }));
    expect(dupSession.acceptRawProgress(rawProgress({
      identity: dupOwner.identity,
      channel: 'stdout',
      persistedBytes: 2,
    }))).toEqual({
      status: 'protocol_failure',
      failure: { code: 'terminal_source_mismatch', channel: 'stdout' },
    });
    await dupSession.settleRuntimeLoss({ settledAtMs: 500, resourceRelease: 'succeeded' });

    // 自然退出封口：raw 与 text blob 均 100% 完整且零重复字节。
    const settlement = await session.settleRunnerTerminal({
      event: directTerminal({
        identity: owner.identity,
        stdoutNextSequence: seq,
        stdoutObservedBytes: fullBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: inlineEnd,
          persisted_bytes: fullBytes.byteLength,
          sha256: sha256(fullBytes),
        },
        stderrNextSequence: 1,
        stderrObservedBytes: stderrBytes.byteLength,
        stderrDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: stderrBytes.byteLength,
          persisted_bytes: stderrBytes.byteLength,
          sha256: sha256(stderrBytes),
        },
      }),
      sealedAtMs: 700,
    });
    expect(settlement.artifact).toMatchObject({
      status: 'manifest_persisted',
      manifest: {
        stdout: { status: 'complete', sha256: sha256(fullBytes) },
        stderr: { status: 'complete', sha256: sha256(stderrBytes) },
      },
    });
    expect(settlement.text.streams.stdout.blob).toMatchObject({
      status: 'published',
      completeness: 'complete',
      persistedCharacters: fullText.length,
      persistedLines: 121,
    });
    expect(settlement.text.streams.stderr.blob).toMatchObject({
      status: 'published',
      completeness: 'complete',
      persistedCharacters: stderrBytes.byteLength,
    });
  });

  it('取消 16 MiB 突发与 16 MiB NUL 二进制突发：取消快速收口且保留完整 raw SHA-256，NUL 投影保持高速', async () => {
    // 1. user_cancelled during 16 MiB text burst
    const cancelRawRoot = await createTempRoot('linnya-direct-cancel-raw-');
    const cancelBlobsRoot = await createTempRoot('linnya-direct-cancel-blobs-');
    const cancelOwner = createOwner();
    const cancelSession = await createPipeCommandOutputSession({
      owner: cancelOwner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: cancelRawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 20_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 4_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(cancelBlobsRoot, cancelOwner),
      },
    });
    const cancelTargets = cancelSession.directRawOutputTargets;
    if (!cancelTargets) throw new Error('expected cancel direct targets');
    const burstText = 'cancelled-burst-payload-0123456789abcdef0123456789abcdef\n'.repeat(295_000);
    const burstBytes = Buffer.from(burstText, 'utf8');
    expect(burstBytes.byteLength).toBeGreaterThan(16 * 1024 * 1024);
    await fsp.writeFile(cancelTargets.stdoutPath, burstBytes);
    cancelSession.acceptStarted(started(cancelOwner.identity));
    const inlineEnd = 64 * 1024;
    cancelSession.acceptOutput(outputChunk({
      identity: cancelOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: burstBytes.subarray(0, inlineEnd),
    }));
    const cancelSettlement = await cancelSession.settleRunnerTerminal({
      event: directTerminal({
        identity: cancelOwner.identity,
        terminationCause: 'user_cancelled',
        stdoutNextSequence: 1,
        stdoutObservedBytes: burstBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: inlineEnd,
          persisted_bytes: burstBytes.byteLength,
          sha256: sha256(burstBytes),
        },
      }),
      sealedAtMs: 800,
    });
    // Raw 100% 完整且 SHA-256 精确；文本层有界收口并诚实标 incomplete。
    expect(cancelSettlement.artifact).toMatchObject({
      status: 'manifest_persisted',
      manifest: {
        stdout: {
          status: 'complete',
          observed_bytes: burstBytes.byteLength,
          persisted_bytes: burstBytes.byteLength,
          sha256: sha256(burstBytes),
        },
      },
    });
    expect(cancelSettlement.text.streams.stdout).toMatchObject({
      sourceCompletion: 'interrupted',
      blob: { status: 'published', completeness: 'incomplete' },
    });
    if (cancelSettlement.text.streams.stdout.blob.status === 'published') {
      expect(cancelSettlement.text.streams.stdout.blob.persistedCharacters)
        .toBeLessThanOrEqual(inlineEnd + 256 * 1024);
    }

    // 2. 16 MiB NUL 二进制突发自然退出：控制字节快路径与单行省略结果完全准确
    const nulRawRoot = await createTempRoot('linnya-direct-nul-raw-');
    const nulBlobsRoot = await createTempRoot('linnya-direct-nul-blobs-');
    const nulOwner = createOwner();
    const nulSession = await createPipeCommandOutputSession({
      owner: nulOwner,
      artifactPort: createFileCommandOutputArtifactPort({ storageRoot: nulRawRoot }),
      enableDirectRawOutput: true,
      text: {
        encoding: 'utf-8',
        observation: createBoundedPipeCommandOutputObservation({
          maxEvents: 1_024,
          maxCharacters: 8_000,
        }),
        currentLogicalLineLimits: { maxCharactersPerCurrentLine: 20_000 },
        agentTextProjectionLimits: { maxCharactersPerStream: 4_000, maxLinesPerStream: 200 },
        openWriter: createRealTextWriterFactory(nulBlobsRoot, nulOwner),
      },
    });
    const nulTargets = nulSession.directRawOutputTargets;
    if (!nulTargets) throw new Error('expected nul direct targets');
    const nulBytes = Buffer.alloc(16 * 1024 * 1024, 0);
    await fsp.writeFile(nulTargets.stdoutPath, nulBytes);
    nulSession.acceptStarted(started(nulOwner.identity));
    nulSession.acceptOutput(outputChunk({
      identity: nulOwner.identity,
      channel: 'stdout',
      sequence: 0,
      bytes: nulBytes.subarray(0, 64 * 1024),
    }));
    const nulSettlement = await nulSession.settleRunnerTerminal({
      event: directTerminal({
        identity: nulOwner.identity,
        stdoutNextSequence: 1,
        stdoutObservedBytes: nulBytes.byteLength,
        stdoutDirectWrite: {
          status: 'persisted',
          inline_delivered_bytes: 64 * 1024,
          persisted_bytes: nulBytes.byteLength,
          sha256: sha256(nulBytes),
        },
      }),
      sealedAtMs: 900,
    });
    expect(nulSettlement.artifact).toMatchObject({
      status: 'manifest_persisted',
      manifest: {
        stdout: {
          status: 'complete',
          observed_bytes: nulBytes.byteLength,
          sha256: sha256(nulBytes),
        },
      },
    });
    expect(nulSettlement.text.streams.stdout.projection).toMatchObject({
      status: 'complete',
      facts: {
        logicalLinesWithOmissions: 1,
        logicalLineOmittedCharacters: nulBytes.byteLength * 4 - 20_000,
      },
    });
  }, 30_000);
});
