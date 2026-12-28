import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import {
  LINNYA_COMMAND_TOOL_NAME,
  LinnyaCommandToolStructuredResultSchema,
  type LinnyaCommandToolResultData,
} from '@app/schemas';
import { CommandAgentRunIdSchema } from '@app/schemas/commands';
import {
  DOCUMENT_DIFF_INLINE_MAX_BYTES,
  DocumentVersionDiffReportSchema,
  DocumentVersionHistoryReportSchema,
} from '@app/schemas/document-version-diff';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withActionActor } from 'src/domains/action-ledger';
import { createCommandRunPermissionSnapshot } from 'src/domains/commands/features/permission-settings';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { ASSET_LEDGER_SCHEMAS } from 'src/domains/assets/features/asset-ledger/infrastructure/sqlite/schemas/assetLedger.schema';
import { DOCUMENT_COMMENT_SCHEMAS } from 'src/domains/comments/infrastructure/sqlite/commentSchema';
import { DOCUMENT_REFERENCE_SCHEMAS } from 'src/domains/document-references';
import { MarkdownSchemaProvider } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/markdownSchemaProvider';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
  type DocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { LinnyaCommandTool } from 'src/tools/commands/linnya_command';
import type { ToolContext } from 'src/tools/types';
import { createNodePhysicalFileReader } from '../../../adapters/file-read';
import { createVisionForegroundMask } from '../../../adapters/foreground-mask';
import { createLinnyaCommandRuntime } from '../../linnya-command';
import { invokePluginCliContribution } from '../../plugin-cli-shell-bridge';
import { createCoreCli } from '../orchestration/createCoreCli';

function markdownDocJson(paragraphText: string): string {
  return JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'rootBlock',
        attrs: { id: 'rb-1' },
        content: [{ type: 'baseBlock', attrs: { id: 'bb-1', blockType: 'base' }, content: [{ type: 'text', text: paragraphText }] }],
      },
    ],
  });
}

function createPermission(level: 'read_only' | 'standard' = 'standard') {
  return createCommandRunPermissionSnapshot({
    settings: {
      schema_version: 1,
      kind: 'command_permission_settings',
      revision: 1,
      permission_level: level,
      internal_data_access: 'allowed',
      external_command_approval: 'user_only',
      gui_control: 'denied',
      local_ipc_control: 'denied',
      process_lifecycle: 'terminate_with_run',
    },
    rootAgentRunId: CommandAgentRunIdSchema.parse('run_cli_history_diff'),
    capturedAtMs: 100,
  });
}

describe('Core CLI linnya history / diff / restore (real SQLite + dual-entry parity)', () => {
  let db: Database.Database;
  let conversationRoot: string;
  let shellCli: ReturnType<typeof createCoreCli>;
  let terminalCli: ReturnType<typeof createCoreCli>;
  let registeredHook: DocumentTypeBackendHook | undefined;
  let pluginEnabled = true;
  const publish = vi.fn();
  const record = vi.fn();

  beforeEach(async () => {
    publish.mockClear();
    record.mockReset();
    installWorkspaceMutationPublisher(publish);
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const sql of [
      ...CORE_SCHEMAS,
      ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
      ...ASSET_LEDGER_SCHEMAS,
      ...DOCUMENT_REFERENCE_SCHEMAS,
      ...DOCUMENT_COMMENT_SCHEMAS,
      ...new MarkdownSchemaProvider().getSchema(),
    ]) {
      db.exec(sql);
    }
    db.prepare('INSERT INTO projects(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('proj-a', 'Project A', 1, 1);
    db.prepare('INSERT INTO projects(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('proj-b', 'Project B', 1, 1);

    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('md-1', 'proj-a', 'document', 'notes.md', 1, 1);
    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('md-other', 'proj-b', 'document', 'secret.md', 1, 1);
    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('md-trashed', 'proj-a', 'document', 'trashed.md', 1, 1, 50);
    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('deck-1', 'proj-a', 'presentation', 'Pitch.slides', 1, 1);
    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('unsupported-1', 'proj-a', 'unsupported_fixture', 'rawdoc', 1, 1);

    db.prepare('INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id) VALUES (?, ?, ?, ?, ?, ?, NULL)')
      .run('v1', 'md-1', 1, markdownDocJson('Hello v1'), 8, 1000);
    db.prepare('INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id) VALUES (?, ?, ?, ?, ?, ?, NULL)')
      .run('v2', 'md-1', 2, markdownDocJson('Hello v2'), 8, 2000);

    pluginEnabled = true;
    registeredHook = {
      docType: 'presentation',
      displayName: 'Slides',
      fileExtension: '.slides',
      isEnabled: () => pluginEnabled,
      versionDiff: {
        supportedModes: ['normalized', 'raw'],
        listRetained: () => ({
          versions: [
            { versionId: 's2', order: 2, createdAt: 2000, isCurrent: true, revisionKind: 'edit' },
            { versionId: 's1', order: 1, createdAt: 1000, isCurrent: false, revisionKind: 'codegen' },
          ],
          hasPendingChanges: false,
        }),
        resolveAndReadDiffPair: ({ mode }) => ({
          from: { versionId: 's1', order: 1, createdAt: 1000, isCurrent: false, revisionKind: 'codegen' },
          to: { versionId: 's2', order: 2, createdAt: 2000, isCurrent: true, revisionKind: 'edit' },
          beforeText: mode === 'raw' ? '/*id*/line 1\r\n' : 'line 1\n',
          afterText: mode === 'raw' ? '/*id*/line 2\r\n' : 'line 2\n',
          comparedScope: 'deck_source',
          equivalenceNotice: 'Covers deck source only.',
          hasPendingChanges: false,
        }),
      },
    };
    registerDocumentTypeBackendHook(registeredHook);

    conversationRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-core-cli-history-diff-'));
    const createFor = (environment: 'agent_shell' | 'terminal') => createCoreCli(
      db,
      4000,
      createNodePhysicalFileReader(),
      createVisionForegroundMask(),
      {
        runs: { readCandidates: async () => new Map() },
        approvals: { readControlPending: () => [] },
      },
      { environment },
    );
    shellCli = createFor('agent_shell');
    terminalCli = createFor('terminal');
  });

  afterEach(async () => {
    if (registeredHook) unregisterDocumentTypeBackendHook('presentation', registeredHook);
    clearWorkspaceMutationPublisherForTesting();
    db?.close();
    if (conversationRoot) {
      await fsp.rm(conversationRoot, { recursive: true, force: true });
    }
  });

  function runViaShell(argv: readonly string[], level: 'read_only' | 'standard' = 'standard') {
    const permission = createPermission(level);
    return invokePluginCliContribution({
      target: { kind: 'core' },
      argv,
      scope: {
        conversationId: 'conv-1',
        agentRunId: 'run-1',
        conversationRoot,
        invocationIdPrefix: 'shell-call-1',
        permission: {
          internalDataAccess: permission.internal_data_access,
          effectiveLevel: permission.permission_level,
        },
        permissionSubject: 'this run',
        hostInference: { status: 'unavailable', reason: 'test' },
        signals: [],
      },
      dependencies: {
        coreCli: shellCli,
        resolveCli: () => undefined,
        readConversationProjectId: async () => 'proj-a',
        internalDataContext: Object.freeze({ databaseService: Object.freeze({ getDb: () => db }) }),
        createInvocationId: () => 'inv-1',
      },
    });
  }

  async function runFromTerminal(
    argv: readonly string[],
    level: 'read_only' | 'standard' = 'standard',
  ): Promise<LinnyaCommandToolResultData> {
    const admission = {
      async withAdmission<T>(_req: { readonly conversationId: string }, fn: (dir: { identity: ReturnType<typeof deriveConversationWorkDirectoryIdentity>; absolutePath: string; status: 'existing' }) => Promise<T>) {
        return fn({
          identity: deriveConversationWorkDirectoryIdentity('conv-1'),
          absolutePath: conversationRoot,
          status: 'existing',
        });
      },
    };
    const runtime = createLinnyaCommandRuntime({
      dependencies: {
        coreCli: terminalCli,
        resolveCli: () => undefined,
        readConversationProjectId: async () => 'proj-a',
        internalDataContext: Object.freeze({ databaseService: Object.freeze({ getDb: () => db }) }),
        actionLedger: { actorForRun: () => { throw new Error('Expected the authorized Host call actor'); }, record },
      },
      conversationAdmission: admission,
      readExternalSender: () => ({ entry: 'linnya_cli' }),
      diagnostics: { recordUnexpectedFailure: vi.fn() },
    });
    const toolCallId = ToolCallIdSchema.parse('call_cli_history_diff');
    const context: ToolContext = {
      conversationId: 'conv-1',
      runId: RunIdSchema.parse('run_cli_history_diff'),
      parentToolCallId: toolCallId,
      authorizedHostToolCall: { toolName: LINNYA_COMMAND_TOOL_NAME, toolCallId },
      commandRunPermission: { status: 'available', snapshot: createPermission(level) },
      linnyaCommandRuntime: runtime,
    };
    const raw = await withActionActor({ kind: 'external' }, () => new LinnyaCommandTool().run({ argv }, context));
    return LinnyaCommandToolStructuredResultSchema.parse(JSON.parse(raw)).data;
  }

  it('produces identical structured JSON in a conversation Shell and from a terminal for history & diff', async () => {
    const shellHistory = await runViaShell(['history', 'workspace:/notes.md']);
    const toolHistory = await runFromTerminal(['history', 'workspace:/notes.md']);
    expect(shellHistory.exitCode).toBe(0);
    expect(toolHistory.stdout).toBe(shellHistory.stdout);
    const parsedHistory = DocumentVersionHistoryReportSchema.parse(JSON.parse(shellHistory.stdout));
    expect(parsedHistory.versions.map(v => v.order)).toEqual([2, 1]);

    const shellDiff = await runViaShell(['diff', 'workspace:/notes.md']);
    const toolDiff = await runFromTerminal(['diff', 'workspace:/notes.md']);
    expect(shellDiff.exitCode).toBe(0);
    expect(toolDiff.stdout).toBe(shellDiff.stdout);
    const parsedDiff = DocumentVersionDiffReportSchema.parse(JSON.parse(shellDiff.stdout));
    expect(parsedDiff.stats.changed).toBe(true);
    expect(parsedDiff.output.mode).toBe('inline');
    expect(parsedDiff.output.inlineText).toContain('-Hello v1');
    expect(parsedDiff.output.inlineText).toContain('+Hello v2');
  });

  it.each(['prev', 'previous'])('compares %s with an explicit historical target across a retention gap', async alias => {
    for (const order of [4, 6]) {
      db.prepare('INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id) VALUES (?, ?, ?, ?, ?, ?, NULL)')
        .run(`v${order}`, 'md-1', order, markdownDocJson(`Hello v${order}`), 8, order * 1000);
    }
    const args = ['diff', 'workspace:/notes.md', '--from', alias, '--to', '4'];
    const shell = await runViaShell(args);
    expect(shell.exitCode).toBe(0);
    const external = await runFromTerminal(args);
    expect(external.stdout).toBe(shell.stdout);
    const report = DocumentVersionDiffReportSchema.parse(JSON.parse(shell.stdout));
    expect(report.from.order).toBe(2);
    expect(report.to.order).toBe(4);
    expect(report.output.inlineText).toContain('-Hello v2');
    expect(report.output.inlineText).toContain('+Hello v4');
  });

  it('restores committed Markdown and preserves its source even after that source is pruned', async () => {
    const path = 'workspace:/notes.md';
    const result = await runFromTerminal(['restore', path, '--to', '1', '--yes']);
    const restored = { order: 3, isCurrent: true, restoredFrom: { versionId: 'v1', createdAt: 1000 } };
    expect(JSON.parse(result.stdout)).toMatchObject({ documentId: 'md-1', current: restored });
    expect(record).toHaveBeenCalledExactlyOnceWith({
      kind: 'external', run: expect.objectContaining({ runId: 'run_cli_history_diff', toolCallId: 'call_cli_history_diff' }),
    }, {
      projectId: 'proj-a', documentId: 'md-1', documentType: 'document', action: 'update',
      beforeRef: 'v2', afterRef: JSON.parse(result.stdout).current.versionId,
    });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      type: 'workspace.document.updated', source: 'tool', documentId: 'md-1', versionNumber: 3,
    }));
    const diff = await runFromTerminal(['diff', path, '--from', '1', '--to', '3', '--raw']);
    expect(DocumentVersionDiffReportSchema.parse(JSON.parse(diff.stdout)).stats.changed).toBe(false);

    db.prepare('DELETE FROM document_versions WHERE id = ?').run('v1');
    const history = await runFromTerminal(['history', path]);
    const report = DocumentVersionHistoryReportSchema.parse(JSON.parse(history.stdout));
    expect(report.versions).toMatchObject([{ ...restored, revisionKind: 'restore' }, { versionId: 'v2' }]);
  });

  it('rolls back content and provenance together when the ledger fails', async () => {
    record.mockImplementationOnce(() => { throw new Error('ledger write failed'); });
    await expect(runFromTerminal(['restore', 'workspace:md-1', '--to', '1', '--yes'])).rejects.toThrow('restore_failed');
    const history = await runFromTerminal(['history', 'workspace:/notes.md']);
    expect(DocumentVersionHistoryReportSchema.parse(JSON.parse(history.stdout)).versions.map(v => v.order)).toEqual([2, 1]);
    expect(db.prepare('SELECT COUNT(*) FROM markdown_version_restores').pluck().get()).toBe(0);
    expect(publish).not.toHaveBeenCalled();
  });

  it('requires both confirmation and internal write permission before restoring', async () => {
    const argv = ['restore', 'workspace:/notes.md', '--to', '1'];
    await expect(runFromTerminal(argv)).rejects.toThrow('--yes');
    await expect(runFromTerminal([...argv, '--yes'], 'read_only')).rejects.toThrow('permission_denied');
    expect(publish).not.toHaveBeenCalled();
  });

  it.each([
    ['notes.md', '99', 'version_not_found'],
    ['notes.md', '2', 'version_conflict'],
    ['trashed.md', '1', 'document_not_found'],
    ['secret.md', '1', 'document_not_found'],
  ])('rejects restore of %s to version %s without writing', async (name, order, code) => {
    await expect(runFromTerminal(['restore', `workspace:/${name}`, '--to', order, '--yes'])).rejects.toThrow(code);
    expect(publish).not.toHaveBeenCalled();
    expect(db.prepare('SELECT COUNT(*) FROM document_versions').pluck().get()).toBe(2);
  });

  it('allows read_only inline diff and rejects read_only --out before touching conversationRoot', async () => {
    const roInline = await runViaShell(['diff', 'workspace:/notes.md'], 'read_only');
    expect(roInline.exitCode).toBe(0);

    await expect(runViaShell(['diff', 'workspace:/notes.md', '--out'], 'read_only'))
      .rejects.toMatchObject({ code: 'permission_denied' });
    await expect(runFromTerminal(['diff', 'workspace:/notes.md', '--out'], 'read_only'))
      .rejects.toThrow('permission_denied');
    expect(await fsp.readdir(conversationRoot)).toEqual([]);
  });

  it('writes unique non-overwriting diff files on repeated --out calls and rejects symlinked document-diffs', async () => {
    const first = JSON.parse((await runViaShell(['diff', 'workspace:/Pitch.slides', '--out'])).stdout);
    const second = JSON.parse((await runViaShell(['diff', 'workspace:/Pitch.slides', '--raw', '--out'])).stdout);
    const firstReport = DocumentVersionDiffReportSchema.parse(first);
    const secondReport = DocumentVersionDiffReportSchema.parse(second);

    expect(firstReport.output.mode).toBe('file');
    expect(secondReport.output.mode).toBe('file');
    expect(firstReport.output.fileName).not.toBe(secondReport.output.fileName);

    const files = await fsp.readdir(path.join(conversationRoot, 'document-diffs'));
    expect(files.sort()).toEqual([firstReport.output.fileName!, secondReport.output.fileName!].sort());

    const outside = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-symlink-target-'));
    const symlinkRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-symlink-conv-'));
    const previousRoot = conversationRoot;
    try {
      await fsp.symlink(outside, path.join(symlinkRoot, 'document-diffs'));
      conversationRoot = symlinkRoot;
      const rejected = await runViaShell(['diff', 'workspace:/notes.md', '--out']);
      expect(rejected.exitCode).toBe(1);
      expect(JSON.parse(rejected.stderr)).toMatchObject({ ok: false, error: { code: 'output_unwritable' } });
    } finally {
      conversationRoot = previousRoot;
      await fsp.rm(symlinkRoot, { recursive: true, force: true });
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });

  it('truncates large inline diffs cleanly at 48 KiB line boundaries while keeping valid JSON', async () => {
    const big1 = Array.from({ length: 1200 }, (_, i) => `Row ${i} original 中文`).join('\n\n');
    const big2 = Array.from({ length: 1200 }, (_, i) => `Row ${i} modified 中文`).join('\n\n');
    db.prepare('INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id) VALUES (?, ?, ?, ?, ?, ?, NULL)')
      .run('v3', 'md-1', 3, markdownDocJson(big1), big1.length, 3000);
    db.prepare('INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id) VALUES (?, ?, ?, ?, ?, ?, NULL)')
      .run('v4', 'md-1', 4, markdownDocJson(big2), big2.length, 4000);

    const result = await runViaShell(['diff', 'workspace:/notes.md', '--from', '3', '--to', '4']);
    expect(result.exitCode).toBe(0);
    const parsed = DocumentVersionDiffReportSchema.parse(JSON.parse(result.stdout));
    expect(parsed.output.truncated).toBe(true);
    expect(parsed.output.displayedBytes).toBeLessThanOrEqual(DOCUMENT_DIFF_INLINE_MAX_BYTES);
    expect(parsed.output.totalBytes).toBeGreaterThan(DOCUMENT_DIFF_INLINE_MAX_BYTES);
    expect(parsed.notice).toContain('--out');
  });

  it('returns dedicated failure codes for cross-project, trashed, disabled plugin, and unsupported types', async () => {
    const crossProject = await runViaShell(['history', 'workspace:/secret.md']);
    expect(crossProject.exitCode).toBe(1);
    expect(JSON.parse(crossProject.stderr)).toMatchObject({ error: { code: 'document_not_found' } });

    const trashed = await runViaShell(['history', 'workspace:/trashed.md']);
    expect(trashed.exitCode).toBe(1);
    expect(JSON.parse(trashed.stderr)).toMatchObject({ error: { code: 'document_not_found' } });

    pluginEnabled = false;
    const disabled = await runViaShell(['history', 'workspace:/Pitch.slides']);
    expect(disabled.exitCode).toBe(1);
    expect(JSON.parse(disabled.stderr)).toMatchObject({ error: { code: 'plugin_unavailable' } });

    const unsupported = await runViaShell(['history', 'workspace:/rawdoc']);
    expect(unsupported.exitCode).toBe(1);
    expect(JSON.parse(unsupported.stderr)).toMatchObject({ error: { code: 'diff_unsupported' } });
  });
});
