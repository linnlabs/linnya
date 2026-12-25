import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { promises as fs } from 'node:fs';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {
  ConversationControlProjectsResponseSchema,
  CoreCliToolResultDataSchema,
  PluginCliToolResultDataSchema,
} from '@app/schemas';
import {
  DocumentVersionDiffReportSchema,
  DocumentVersionHistoryReportSchema,
} from '@app/schemas/document-version-diff';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { startApprovalModelFixture, writeApprovalModelCatalog } from './fixtures/runtimeChatModel';
import { AGENT_ENVIRONMENT_VARIABLES } from '../functions/detectCliExecutor';

const repoRoot = path.resolve(import.meta.dirname, '../../../..');
const cliEntry = path.join(repoRoot, 'apps/linnya-cli/bin/linnya.cjs');
const slidesBackendEntry = path.join(repoRoot, 'packages/plugins/slides/dist/backend/index.cjs');
const canvasBackendEntry = path.join(repoRoot, 'packages/plugins/canvas/dist/backend/index.cjs');
const runtimeSuite = process.env.LINNYA_CLI_RUNTIME_E2E === '1' ? describe : describe.skip;

const temporaryRoots: string[] = [];
const liveRuntimes: ChildProcessWithoutNullStreams[] = [];
const modelServers: Server[] = [];

afterEach(async () => {
  await Promise.all(liveRuntimes.splice(0).map(async child => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await waitForClose(child).catch(() => undefined);
  }));
  await Promise.all(temporaryRoots.splice(0).map(root => (
    fs.rm(root, { recursive: true, force: true })
  )));
  await Promise.all(modelServers.splice(0).map(server => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  })));
});

const SLIDES_V1_SOURCE = `const overview = createSlide({ slideKey: "overview" });
overview.add(createText({ editKey: "headline", content: "Aurora" }));
compose({
  title: "Aurora",
  slides: [overview],
});
`;

const SLIDES_V2_SOURCE = `const overview = /*@slides-id:a0123456789abcdef*/createSlide({ slideKey: "overview" });
overview.add(/*@slides-id:a1123456789abcdef*/createText({ editKey: "headline", content: "Aurora Borealis" }));
compose({
  title: "Aurora",
  slides: [overview],
});
`;

runtimeSuite('Unified Document History & Diff -> Real Runtime Process E2E', () => {
  it('enforces dual-entry parity, safe --out conversation artifacts, pending revision isolation, and Slides marker projection', async () => {
    await Promise.all([
      fs.access(slidesBackendEntry).catch(() => {
        throw new Error(
          `Missing built Slides backend artifact at ${slidesBackendEntry}. Run pnpm run smoke:plugin:slides:artifact first.`,
        );
      }),
      fs.access(canvasBackendEntry).catch(() => {
        throw new Error(
          `Missing built Canvas backend artifact at ${canvasBackendEntry}. Run pnpm --dir packages/plugins/canvas run package:artifact first.`,
        );
      }),
    ]);

    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-unified-history-diff-e2e-'));
    temporaryRoots.push(root);
    const workspace = path.join(root, 'workspace');
    const connectionFile = path.join(root, 'connection.json');
    const modelCatalog = path.join(root, 'models.json');
    const fixture = await startApprovalModelFixture();
    modelServers.push(fixture.server);
    await fs.mkdir(workspace, { recursive: true });
    await writeApprovalModelCatalog(modelCatalog, fixture.url);

    const environment = await createRuntimeEnvironment({
      connectionFile,
      modelCatalog,
      backendPluginDirs: [
        path.join(repoRoot, 'packages/plugins/slides'),
        path.join(repoRoot, 'packages/plugins/canvas'),
      ],
    });
    const runtime = await startRuntime({ workspace, environment });

    const createdProject = ConversationControlProjectsResponseSchema.parse(
      parseJson((await runCli(['projects', 'create', 'Unified History Diff E2E'], environment)).stdout),
    );
    if (createdProject.action !== 'create') throw new Error('Expected project creation');
    const projectId = createdProject.project.project_id;

    // 1. Create Markdown doc via real write_file (v1 committed), add committed v2 row,
    //    then overwrite via real write_file to produce a real uncommitted pending revision.
    const mdV1 = await runCli([
      'tools', 'call', 'write_file', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({
        locator: 'workspace:/notes.md',
        content: '# Notes\n\nAlpha committed line.\n',
      }),
    ], environment);
    expect(mdV1.code, mdV1.stderr).toBe(0);

    // 2. Seed 2 committed Slides versions via real write_file calls.
    const slidesV1 = await runCli([
      'tools', 'call', 'write_file', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({
        locator: 'workspace:/Pitch.slides',
        content: SLIDES_V1_SOURCE,
      }),
    ], environment);
    expect(slidesV1.code, slidesV1.stderr).toBe(0);

    const slidesV2 = await runCli([
      'tools', 'call', 'write_file', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({
        locator: 'workspace:/Pitch.slides',
        content: SLIDES_V2_SOURCE,
      }),
    ], environment);
    expect(slidesV2.code, slidesV2.stderr).toBe(0);

    const dbPath = path.join(workspace, 'workspace', 'workspace.sqlite');
    let slidesNodeId = '';
    {
      const database = new Database(dbPath, { fileMustExist: true });
      try {
        const mdNode = database
          .prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ? AND deleted_at IS NULL')
          .get(projectId, 'notes.md') as { id: string } | undefined;
        if (!mdNode) throw new Error('Expected notes.md workspace node');
        const v1Row = database
          .prepare('SELECT content_json, char_count FROM document_versions WHERE node_id = ? AND version_number = 1')
          .get(mdNode.id) as { content_json: string; char_count: number } | undefined;
        if (!v1Row) throw new Error('Expected Markdown v1 committed row');
        const v2Json = v1Row.content_json.replace('Alpha committed line.', 'Beta committed line.');
        database.prepare(`
          INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id)
          VALUES (?, ?, ?, ?, ?, ?, NULL)
        `).run('md-e2e-v2', mdNode.id, 2, v2Json, v1Row.char_count, Date.now());

        const slidesNode = database
          .prepare('SELECT id FROM workspace_nodes WHERE project_id = ? AND name = ? AND deleted_at IS NULL')
          .get(projectId, 'Pitch.slides') as { id: string } | undefined;
        if (!slidesNode) throw new Error('Expected Pitch.slides workspace node');
        slidesNodeId = slidesNode.id;
      } finally {
        database.close();
      }
    }

    const mdPendingWrite = await runCli([
      'tools', 'call', 'write_file', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({
        locator: 'workspace:/notes.md',
        content: '# Notes\n\nSecret uncommitted draft text must never enter diff\n',
      }),
    ], environment);
    expect(mdPendingWrite.code, mdPendingWrite.stderr).toBe(0);

    // 3. External core_cli calls: history, inline diff, and diff --out for Markdown.
    const mdHistoryCall = await callCoreCli(projectId, ['history', 'workspace:/notes.md'], environment);
    const mdHistory = DocumentVersionHistoryReportSchema.parse(JSON.parse(mdHistoryCall.data.stdout));
    expect(mdHistory.docType).toBe('document');
    expect(mdHistory.hasPendingChanges).toBe(true);
    expect(mdHistory.versions.length).toBeGreaterThanOrEqual(2);
    const directHistory = await runCli(['history', 'workspace:/notes.md', '--project', projectId, '--timeout', '30000'], environment);
    expect(directHistory).toEqual({ code: 0, stdout: mdHistoryCall.data.stdout, stderr: '' });

    const pendingRestore = await runCli([
      'tools', 'call', 'core_cli', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({ argv: ['restore', 'workspace:/notes.md', '--to', '1', '--yes'] }),
    ], environment);
    expect(pendingRestore.code, pendingRestore.stdout).toBe(8);
    expect(pendingRestore.stderr).toContain('version_conflict');

    const mdDiffCall = await callCoreCli(projectId, ['diff', 'workspace:/notes.md'], environment);
    const mdDiff = DocumentVersionDiffReportSchema.parse(JSON.parse(mdDiffCall.data.stdout));
    expect(mdDiff.hasPendingChanges).toBe(true);
    expect(mdDiff.output.mode).toBe('inline');
    expect(mdDiff.output.inlineText).toContain('-Alpha committed line.');
    expect(mdDiff.output.inlineText).toContain('+Beta committed line.');
    expect(mdDiff.output.inlineText).not.toContain('Secret uncommitted draft text');

    const mdOutCall = await callCoreCli(projectId, ['diff', 'workspace:/notes.md', '--out'], environment);
    const mdOut = DocumentVersionDiffReportSchema.parse(JSON.parse(mdOutCall.data.stdout));
    expect(mdOut.output.mode).toBe('file');
    expect(mdOutCall.conversationFiles).toHaveLength(1);
    const outFile = mdOutCall.conversationFiles[0]!;
    expect(outFile.locator).toBe(mdOut.output.filePath);
    const outStat = await fs.stat(outFile.path);
    expect(outStat.isFile()).toBe(true);
    const diskBytes = await fs.readFile(outFile.path, 'utf8');
    expect(Buffer.byteLength(diskBytes, 'utf8')).toBe(mdOut.output.totalBytes);
    expect(diskBytes).toContain('-Alpha committed line.');
    expect(diskBytes).toContain('+Beta committed line.');

    // Persisted events & tool messages must NOT leak local absolute paths to conversationRoot.
    const convDirPrefix = path.dirname(path.dirname(outFile.path));
    {
      const database = new Database(dbPath, { fileMustExist: true, readonly: true });
      try {
        const uiRows = database
          .prepare('SELECT payload_json FROM conversation_ui_messages WHERE conversation_id = ?')
          .all(mdOutCall.conversationId) as Array<{ payload_json: string }>;
        expect(uiRows.length).toBeGreaterThan(0);
        for (const row of uiRows) {
          expect(row.payload_json).not.toContain(convDirPrefix);
        }
      } finally {
        database.close();
      }
    }

    // 4. External core_cli calls for Slides: normalized omits /*@slides-id:...*/, --raw keeps it.
    const slidesNormCall = await callCoreCli(projectId, ['diff', 'workspace:/Pitch.slides'], environment);
    const slidesNorm = DocumentVersionDiffReportSchema.parse(JSON.parse(slidesNormCall.data.stdout));
    expect(slidesNorm.docType).toBe('presentation');
    expect(slidesNorm.output.inlineText).not.toContain('/*@slides-id:');
    expect(slidesNorm.output.inlineText).toContain('Aurora Borealis');

    const slidesRawCall = await callCoreCli(projectId, ['diff', 'workspace:/Pitch.slides', '--raw'], environment);
    const slidesRaw = DocumentVersionDiffReportSchema.parse(JSON.parse(slidesRawCall.data.stdout));
    expect(slidesRaw.output.inlineText).toContain('/*@slides-id:');

    const deckPath = 'workspace:/Pitch.slides';
    const restore = await callCoreCli(projectId, ['restore', deckPath, '--to', '1', '--yes'], environment);
    const restoredHistory = await callCoreCli(projectId, ['history', deckPath], environment);
    const { versions } = DocumentVersionHistoryReportSchema.parse(JSON.parse(restoredHistory.data.stdout));
    expect(versions.map(version => version.order)).toEqual([3, 2, 1]);
    const source = { versionId: slidesRaw.from.versionId, createdAt: slidesRaw.from.createdAt };
    expect(versions[0]).toMatchObject({ revisionKind: 'restore', restoredFrom: source, isCurrent: true });
    expect(JSON.parse(restore.data.stdout)).toMatchObject({
      current: { order: 3, versionId: versions[0].versionId, restoredFrom: source },
    });
    const verify = await callCoreCli(projectId, ['diff', deckPath, '--from', '1', '--to', '3', '--raw'], environment);
    expect(DocumentVersionDiffReportSchema.parse(JSON.parse(verify.data.stdout)).stats.changed).toBe(false);

    // 5. Non-whitelisted core_cli subcommand must be rejected cleanly.
    const blockedSubcommand = await runCli([
      'tools', 'call', 'core_cli', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({ argv: ['changes'] }),
    ], environment);
    expect(blockedSubcommand.code).not.toBe(0);
    expect(blockedSubcommand.stderr).toContain('history, diff, restore, schedules');

    // 6. Legacy Slides plugin_cli history / diff are retired and must exit with code 2.
    for (const legacySubcommand of ['history', 'diff'] as const) {
      const retiredCall = await runCli([
        'tools', 'call', 'plugin_cli', '--project', projectId, '--timeout', '30000',
        '--args-json', JSON.stringify({ plugin_id: 'slides', argv: [legacySubcommand, '--presentation', slidesNodeId] }),
      ], environment);
      expect(retiredCall.code, retiredCall.stdout).toBe(8);
      const retiredEnvelope = parseJson(retiredCall.stderr) as {
        ok: boolean;
        tool: { payload: { error?: string } };
      };
      expect(retiredEnvelope.ok).toBe(false);
      expect(retiredEnvelope.tool.payload.error).toContain('exited with code 2');
      expect(retiredEnvelope.tool.payload.error).toContain('Expected one of: render, inspect, export, fonts');
    }

    // 7. In-app Agent Shell parity: linnya history & linnya diff inside real Shell run equal external core_cli output.
    const runShellAndExtractStdout = async (command: string): Promise<string> => {
      fixture.command = command;
      const sendResult = await runCli([
        'send', `Run ${command}`, '--project', projectId,
        '--agent', 'default', '--model', 'approval-fixture',
      ], environment);
      expect(sendResult.code, sendResult.stderr).toBe(0);
      const receipt = readReceipt(sendResult);
      const statusResult = await runCli([
        'status', receipt.conversation_id, '--run', receipt.run_id,
        '--watch', '--interval', '250', '--timeout', '30000',
      ], environment);
      expect(statusResult.code, statusResult.stderr).toBe(0);
      expect(readLastJsonLine(statusResult.stdout)).toMatchObject({
        snapshot: { run_id: receipt.run_id, status: 'completed' },
      });

      const messagesResult = await runCli([
        'messages', receipt.conversation_id, '--limit', '20',
      ], environment);
      expect(messagesResult.code, messagesResult.stderr).toBe(0);
      const messagesPayload = parseJson(messagesResult.stdout) as {
        messages?: Array<{
          run_id?: string;
          message_type?: string;
          payload?: {
            tool_name?: string;
            data?: {
              presentationText?: string;
              terminal?: { exitCode?: number };
            };
          };
        }>;
      };
      const shellMessage = messagesPayload.messages?.find(
        msg => msg.run_id === receipt.run_id
          && msg.message_type === 'tool_calls'
          && msg.payload?.tool_name === 'shell',
      );
      const presentationText = shellMessage?.payload?.data?.presentationText;
      if (!presentationText) {
        throw new Error(`Expected shell presentationText for ${command}: ${messagesResult.stdout}`);
      }
      expect(shellMessage.payload?.data?.terminal?.exitCode).toBe(0);
      const stdoutMarker = 'stdout:\n';
      const startIndex = presentationText.indexOf(stdoutMarker);
      if (startIndex < 0) {
        throw new Error(`Missing stdout block in ${presentationText}`);
      }
      return presentationText.slice(startIndex + stdoutMarker.length);
    };

    const shellMdHistory = JSON.parse(await runShellAndExtractStdout('linnya history workspace:/notes.md'));
    expect(shellMdHistory).toEqual(mdHistory);

    const shellMdDiff = JSON.parse(await runShellAndExtractStdout('linnya diff workspace:/notes.md'));
    expect(shellMdDiff).toEqual(mdDiff);

    // 8. Canvas unified history & diff: initial single version fails cleanly, agent edits + layout-only move across conversations.
    const canvasCreate = await runCli([
      'tools', 'call', 'write_file', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({
        locator: 'workspace:/Board.canvas',
        content: '',
      }),
    ], environment);
    expect(canvasCreate.code, canvasCreate.stderr).toBe(0);

    const canvasSingleDiff = await runCli([
      'tools', 'call', 'core_cli', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({ argv: ['diff', 'workspace:/Board.canvas'] }),
    ], environment);
    expect(canvasSingleDiff.code).not.toBe(0);
    expect(canvasSingleDiff.stderr).toContain('no_previous_version');

    const callCanvasApply = async (opsFileName: string, ops: unknown[], requestId: string) => {
      const opsPath = path.join(root, opsFileName);
      await fs.writeFile(opsPath, JSON.stringify(ops), 'utf8');
      const applyResult = await runCli([
        'tools', 'call', 'plugin_cli', '--project', projectId, '--new-session', '--timeout', '30000',
        '--input-file', opsPath,
        '--args-json', JSON.stringify({
          plugin_id: 'canvas',
          argv: [
            'apply',
            'workspace:/Board.canvas',
            '--ops-file',
            `conversation:/inputs/${opsFileName}`,
            '--request-id',
            requestId,
          ],
        }),
      ], environment);
      expect(applyResult.code, `${applyResult.stderr}\n${applyResult.stdout}`).toBe(0);
      const envelope = parseJson(applyResult.stdout) as {
        conversation_id: string;
        tool: { payload: { data: unknown } };
      };
      const cliData = PluginCliToolResultDataSchema.parse(envelope.tool.payload.data);
      expect(cliData.exit_code, cliData.stderr).toBe(0);
      return { conversationId: envelope.conversation_id, receipt: parseJson(cliData.stdout) };
    };

    // Conversation A adds a section + document card (creates checkpoint seq 0 -> order 1, live head seq 1 -> order 2).
    const convA = await callCanvasApply(
      'canvas-add.json',
      [
        {
          op: 'add',
          type: 'section',
          ref: '$sec',
          title: 'Architecture Overview',
          width: 480,
        },
        {
          op: 'add',
          type: 'document',
          document: 'workspace:/notes.md',
          near: '$sec',
          side: 'right',
          width: 260,
        },
      ],
      'canvas-e2e-add-1',
    );

    const canvasHistoryAfterAddCall = await callCoreCli(
      projectId,
      ['history', 'workspace:/Board.canvas'],
      environment,
    );
    const canvasHistoryAfterAdd = DocumentVersionHistoryReportSchema.parse(
      JSON.parse(canvasHistoryAfterAddCall.data.stdout),
    );
    expect(canvasHistoryAfterAdd.docType).toBe('canvas');
    expect(canvasHistoryAfterAdd.versions.map(v => v.order)).toEqual([2, 1]);
    expect(canvasHistoryAfterAdd.versions[0]?.isCurrent).toBe(true);

    // 没有真实画布编辑会话时不能伪造草稿捕获或绕过分组撤回。
    const canvasRestore = await runCli([
      'tools', 'call', 'core_cli', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({ argv: ['restore', 'workspace:/Board.canvas', '--to', '1', '--yes'] }),
    ], environment);
    expect(canvasRestore.code, canvasRestore.stdout).toBe(8);
    expect(canvasRestore.stderr).toContain('history_unavailable');

    const canvasDiffAddCall = await callCoreCli(
      projectId,
      ['diff', 'workspace:/Board.canvas'],
      environment,
    );
    const canvasDiffAdd = DocumentVersionDiffReportSchema.parse(JSON.parse(canvasDiffAddCall.data.stdout));
    expect(canvasDiffAdd.output.inlineText).toContain('Architecture Overview');
    expect(canvasDiffAdd.output.inlineText).toContain('workspace:/notes.md');

    // Read card revision via Canvas show so Conversation B can perform a valid layout-only resize.
    const canvasReadResult = await runCli([
      'tools', 'call', 'plugin_cli', '--project', projectId, '--timeout', '30000',
      '--args-json', JSON.stringify({ plugin_id: 'canvas', argv: ['show', 'workspace:/Board.canvas', 'c1'] }),
    ], environment);
    expect(canvasReadResult.code, canvasReadResult.stderr).toBe(0);
    const canvasShowEnvelope = parseJson(canvasReadResult.stdout) as {
      tool: { payload: { data: unknown } };
    };
    const canvasShowData = PluginCliToolResultDataSchema.parse(canvasShowEnvelope.tool.payload.data);
    expect(canvasShowData.exit_code, canvasShowData.stderr).toBe(0);
    const cardDetails = parseJson(canvasShowData.stdout) as { elements: Array<{ id: string; revision: number }> };
    const c1Revision = cardDetails.elements[0]?.revision;
    if (typeof c1Revision !== 'number') {
      throw new Error(`Expected c1 revision from canvas show: ${canvasShowData.stdout}`);
    }

    // Conversation B performs a layout-only resize (checkpoints seq 1 -> order 2, live head seq 2 -> order 3).
    const convB = await callCanvasApply(
      'canvas-layout.json',
      [
        {
          op: 'update',
          id: 'c1',
          revision: c1Revision,
          width: 640,
        },
      ],
      'canvas-e2e-move-2',
    );
    expect(convB.conversationId).not.toBe(convA.conversationId);

    const canvasHistoryFinalCall = await callCoreCli(
      projectId,
      ['history', 'workspace:/Board.canvas'],
      environment,
    );
    const canvasHistoryFinal = DocumentVersionHistoryReportSchema.parse(
      JSON.parse(canvasHistoryFinalCall.data.stdout),
    );
    expect(canvasHistoryFinal.versions.map(v => v.order)).toEqual([3, 2, 1]);

    const canvasLayoutNormCall = await callCoreCli(
      projectId,
      ['diff', 'workspace:/Board.canvas'],
      environment,
    );
    const canvasLayoutNorm = DocumentVersionDiffReportSchema.parse(
      JSON.parse(canvasLayoutNormCall.data.stdout),
    );
    expect(canvasLayoutNorm.from.order).toBe(2);
    expect(canvasLayoutNorm.to.order).toBe(3);
    expect(canvasLayoutNorm.stats.changed).toBe(false);
    expect(canvasLayoutNorm.domainSummary?.payload).toMatchObject({
      added: 0,
      removed: 0,
      contentChanged: 0,
      layoutOnlyMoved: 1,
    });

    const canvasLayoutRawCall = await callCoreCli(
      projectId,
      ['diff', 'workspace:/Board.canvas', '--raw'],
      environment,
    );
    const canvasLayoutRaw = DocumentVersionDiffReportSchema.parse(
      JSON.parse(canvasLayoutRawCall.data.stdout),
    );
    expect(canvasLayoutRaw.stats.changed).toBe(true);
    expect(canvasLayoutRaw.output.inlineText).toContain('640');
    for (const leaked of [convA.conversationId, convB.conversationId]) {
      expect(canvasLayoutRaw.output.inlineText).not.toContain(leaked);
      expect(JSON.stringify(canvasLayoutRaw)).not.toContain(leaked);
    }

    const shellCanvasHistory = JSON.parse(await runShellAndExtractStdout('linnya history workspace:/Board.canvas'));
    expect(shellCanvasHistory).toEqual(canvasHistoryFinal);
    const shellCanvasDiff = JSON.parse(await runShellAndExtractStdout('linnya diff workspace:/Board.canvas'));
    expect(shellCanvasDiff).toEqual(canvasLayoutNorm);

    runtime.child.kill('SIGTERM');
    expect(await waitForClose(runtime.child), runtime.stderr).toBe(0);
    removeLiveRuntime(runtime.child);
  }, 150_000);
});

async function callCoreCli(
  projectId: string,
  argv: readonly string[],
  environment: NodeJS.ProcessEnv,
) {
  const result = await runCli([
    'tools', 'call', 'core_cli', '--project', projectId, '--timeout', '30000',
    '--args-json', JSON.stringify({ argv }),
  ], environment);
  expect(result.code, `${result.stderr}\n${result.stdout}`).toBe(0);
  const envelope = parseJson(result.stdout) as {
    conversation_id: string;
    tool: { payload: { data: unknown } };
    conversation_files?: Array<{ locator: string; path: string; exists: boolean }>;
  };
  const data = CoreCliToolResultDataSchema.parse(envelope.tool.payload.data);
  expect(data.exit_code, data.stderr).toBe(0);
  return {
    conversationId: envelope.conversation_id,
    data,
    conversationFiles: envelope.conversation_files ?? [],
  };
}

async function createRuntimeEnvironment(input: {
  readonly connectionFile: string;
  readonly modelCatalog: string;
  readonly backendPluginDirs: readonly string[];
}): Promise<NodeJS.ProcessEnv> {
  const developmentRoot = path.join(path.dirname(input.connectionFile), 'runtime-host');
  await fs.mkdir(developmentRoot, { recursive: true });
  const relativePluginDirs = input.backendPluginDirs.map(dir => path.relative(repoRoot, dir));
  for (const directory of ['dist', 'extraResources', 'src/features/skills/builtin/skills', 'packages/parser-wasm/pkg-node', ...relativePluginDirs]) {
    await fs.mkdir(path.dirname(path.join(developmentRoot, directory)), { recursive: true });
    await fs.symlink(path.join(repoRoot, directory), path.join(developmentRoot, directory), 'junction');
  }
  return {
    ...process.env,
    ...Object.fromEntries(AGENT_ENVIRONMENT_VARIABLES.map(name => [name, undefined])),
    LINNYA_CLI_CONNECTION_FILE: input.connectionFile,
    LINNYA_AUDIT_LEVEL: undefined,
    NODE_ENV: 'development',
    LINNYA_CLI_RUNTIME_MODULE: path.join(repoRoot, 'dist/main/linnya-cli-runtime.cjs'),
    LINNYA_CLI_DEVELOPMENT_ROOT: developmentRoot,
    LINNYA_PLUGIN_ROOT: path.join(developmentRoot, '_dev_data/plugins'),
    MODEL_REGISTRY_DEFAULTS_PATH: input.modelCatalog,
    LINNYA_PLUGIN_DIRECT_DIRS: undefined,
    LINNYA_PLUGIN_BACKEND_DIRECT_DIRS: input.backendPluginDirs.join(path.delimiter),
  };
}

async function startRuntime(input: {
  readonly workspace: string;
  readonly environment: NodeJS.ProcessEnv;
}): Promise<{
  readonly child: ChildProcessWithoutNullStreams;
  readonly stderr: string;
}> {
  const child = spawn(process.execPath, [
    cliEntry,
    'runtime', 'start',
    '--workspace', input.workspace,
  ], {
    cwd: repoRoot,
    env: input.environment,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  liveRuntimes.push(child);
  child.stdin.end();
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => {
    stderr = `${stderr}${String(chunk)}`.slice(-200_000);
  });
  const ready = await readFirstJsonLine(child, 20_000).catch((error: unknown) => {
    throw new Error(`CLI Runtime ready failed\n${stderr}`, { cause: error });
  });
  const runtimeObj = typeof ready === 'object' && ready !== null ? Reflect.get(ready, 'runtime') : null;
  if (!runtimeObj || typeof runtimeObj !== 'object' || Reflect.get(runtimeObj, 'database_ready') !== true) {
    throw new Error(`CLI Runtime invalid ready frame: ${JSON.stringify(ready)}\n${stderr}`);
  }
  return { child, get stderr() { return stderr; } };
}

function runCli(
  args: readonly string[],
  environment: NodeJS.ProcessEnv,
): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliEntry, ...args], {
      cwd: repoRoot,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += String(chunk); });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += String(chunk); });
    child.once('error', reject);
    child.once('close', code => resolve({ code, stdout, stderr }));
  });
}

function readFirstJsonLine(child: ChildProcessWithoutNullStreams, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for CLI Runtime ready'));
    }, timeoutMs);
    const onData = (chunk: Buffer | string): void => {
      buffer += String(chunk);
      const lineEnd = buffer.indexOf('\n');
      if (lineEnd < 0) return;
      cleanup();
      try {
        resolve(JSON.parse(buffer.slice(0, lineEnd)));
      } catch (error: unknown) {
        reject(error);
      }
    };
    const onClose = (): void => {
      cleanup();
      reject(new Error('CLI Runtime exited before ready'));
    };
    const cleanup = (): void => {
      clearTimeout(timeout);
      child.stdout.off('data', onData);
      child.off('close', onClose);
    };
    child.stdout.on('data', onData);
    child.once('close', onClose);
  });
}

function waitForClose(child: ChildProcessWithoutNullStreams): Promise<number | null> {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for CLI Runtime close')), 15_000);
    child.once('error', reject);
    child.once('close', code => {
      clearTimeout(timeout);
      resolve(code);
    });
  });
}

function parseJson(text: string): unknown {
  return JSON.parse(text.trim());
}

function readLastJsonLine(text: string): unknown {
  const lines = text.trim().split('\n');
  return JSON.parse(lines.at(-1) ?? 'null');
}

function readReceipt(result: { readonly code: number | null; readonly stdout: string; readonly stderr: string }): {
  readonly conversation_id: string;
  readonly run_id: string;
} {
  if (result.code !== 0) throw new Error(`send failed: ${result.stderr}`);
  const value = parseJson(result.stdout);
  const receipt = typeof value === 'object' && value !== null ? Reflect.get(value, 'receipt') : null;
  const conversationId = typeof receipt === 'object' && receipt !== null ? Reflect.get(receipt, 'conversation_id') : null;
  const runId = typeof receipt === 'object' && receipt !== null ? Reflect.get(receipt, 'run_id') : null;
  if (typeof conversationId !== 'string' || typeof runId !== 'string') {
    throw new Error('send receipt missing conversation_id/run_id');
  }
  return { conversation_id: conversationId, run_id: runId };
}

function removeLiveRuntime(child: ChildProcessWithoutNullStreams): void {
  const index = liveRuntimes.indexOf(child);
  if (index >= 0) liveRuntimes.splice(index, 1);
}
