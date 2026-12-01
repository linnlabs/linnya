import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatConversationFileLocator } from '@app/schemas/file-locator';
import type { DeckSpec } from '@plugin/slides/shared';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';

import { PresentationRepository } from '../../persistence/repositories/PresentationRepository';
import { PRESENTATION_DOCUMENT_SCHEMAS } from '../../persistence/schemas/presentation.schema';
import { PRESENTATION_IMAGE_BINDING_SCHEMAS } from '../../persistence/schemas/presentationImageBinding.schema';
import { PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS } from '../../persistence/schemas/presentationSvgGraphicBinding.schema';
import { anchorAuthoringSource } from '../../sandbox/authoringIdentity';
import { writeManualEditsToDeckSource } from '../presentationManualEditing';
import {
  PRESENTATION_HISTORY_SCHEMAS,
  PresentationHistoryRepository,
  PresentationHistoryRuntime,
  PresentationRevisionScope,
} from '../presentationSourceHistory';
import type { SlidesCliDiffReport, SlidesCliHistoryPort, SlidesCliHistoryReport } from './definitions/slidesCli';
import { writeManagedSlidesFile } from './infrastructure/writeManagedSlidesFile';
import { executeSlidesCliDiffCommand, executeSlidesCliHistoryCommand } from './orchestration/executeSlidesCliHistoryCommand';

const AGENT_SOURCE = `const overview = createSlide({ slideKey: "overview" });
overview.add(createText({ editKey: "headline", content: "Aurora" }));
const details = createSlide({ slideKey: "details" });
details.add(createText({ editKey: "body", content: "Solar wind reaches Earth in days." }));

// Agent 写的说明与逻辑：人工修改不能碰这里。
compose({
  title: "Aurora",
  slides: [overview, details],
});
`;

/** Agent 写稿 → Agent 改一行 → 用户在编辑器里拖动、改字 → 外部 Agent 用 CLI 看用户改了什么。 */
describe('Slides CLI history and diff over the real version chain', () => {
  let db: Database.Database;
  let documents: PresentationRepository;
  let runtime: PresentationHistoryRuntime;
  let port: SlidesCliHistoryPort;
  let conversationRoot: string;
  let scope: PresentationRevisionScope;
  const deck: DeckSpec = { title: 'Aurora', slides: [], layout: '16x9' };
  const sources: string[] = [];

  beforeEach(async () => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const sql of [...CORE_SCHEMAS, ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS, ...PRESENTATION_DOCUMENT_SCHEMAS,
      ...PRESENTATION_IMAGE_BINDING_SCHEMAS, ...PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS, ...PRESENTATION_HISTORY_SCHEMAS]) db.exec(sql);
    db.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('p', 'Test', 1, 1);
    db.prepare(`INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at)
      VALUES ('deck','p','presentation','Aurora',1,1)`).run();
    scope = new PresentationRevisionScope();
    const history = new PresentationHistoryRepository(db);
    documents = new PresentationRepository(db, {
      recordRevisionContext: (doc, id) => history.recordContext(id, scope.readSourceTheme(), scope.read(doc)),
    });
    runtime = new PresentationHistoryRuntime({ history, documents, scope,
      compile: async () => deck,
      render: async () => { throw new Error('history and diff never render'); },
      assemble: async () => { throw new Error('history and diff never assemble'); },
      release: () => undefined, reportFailure: () => undefined,
    });
    port = {
      async getDocumentBuildState(presentationId) {
        const current = await documents.getPresentation(presentationId);
        if (!current) throw new Error('presentation missing');
        return { state: 'ready', presentationId, versionId: current.currentRevisionId,
          versionNumber: current.currentRevision, sourceHash: 'unused' };
      },
      listRevisions: presentationId => runtime.listRevisions(presentationId),
      readVersionSource: (presentationId, versionNumber) => runtime.readVersionSource(presentationId, versionNumber),
    };
    conversationRoot = await mkdtemp(path.join(os.tmpdir(), 'slides-history-cli-'));
    sources.length = 0;

    await save(AGENT_SOURCE, 'codegen');
    await save(AGENT_SOURCE.replace('"Aurora" }', '"Aurora borealis" }'), 'codegen');
    const headline = { slideKey: 'overview', editKey: 'headline' };
    await save(writeManualEditsToDeckSource(sources[1], {
      op: 'translate_by', target: headline, targetKind: 'text', delta: { dx: -0.26, dy: 0 },
    }).source, 'edit');
    await save(writeManualEditsToDeckSource(sources[2], {
      op: 'set_text_content', targetKind: 'text', target: { slideKey: 'details', editKey: 'body' },
      content: 'The solar wind takes two to seven days.',
    }).source, 'edit');
  });

  afterEach(async () => {
    await runtime.dispose();
    db.close();
    await rm(conversationRoot, { recursive: true, force: true });
  });

  // 与正式构建一样在文稿作用域里提交，版本上下文（主题、资产）才会随版本一起记下。
  async function save(source: string, origin: 'codegen' | 'edit'): Promise<void> {
    sources.push(source);
    await scope.run('deck', async () => {
      const current = await documents.getPresentation('deck');
      const options = { pptxBuffer: Buffer.from('pptx'), deckSource: source };
      if (!current) await documents.createPresentation('deck', deck, { ...options, origin: 'codegen' });
      else await documents.commitPresentation('deck', deck, { ...options, origin,
        baseRevisionId: current.currentRevisionId, baseRevision: current.currentRevision });
    });
  }

  function diffOutput() {
    const relative = 'slides-diffs/presentation-test';
    return { root: path.join(conversationRoot, relative), directoryReference: formatConversationFileLocator(relative) };
  }

  it('history 新的在前列出每一版的来源，标出当前版本', async () => {
    const result = await executeSlidesCliHistoryCommand({ kind: 'history', presentationId: 'deck', limit: 3 }, port);
    expect(result.exitCode).toBe(0);
    const report: SlidesCliHistoryReport = JSON.parse(result.stdout);
    expect(report.presentation).toEqual({ id: 'deck', currentVersionNumber: 4, hasUnresolvedDraft: false });
    expect(report.totalVersionCount).toBe(4);
    expect(report.truncated).toBe(true);
    expect(report.versions.map(version => [version.versionNumber, version.origin, version.current]))
      .toEqual([[4, 'edit', true], [3, 'edit', false], [2, 'codegen', false]]);
  });

  it('从 Agent 最后一次写入对比到当前：列出编辑器里的每处净变化，diff 文件能逐行对上两版源码', async () => {
    const result = await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck', fromVersion: 2,
      contextLines: 3, includeIdentityMarkers: false, output: diffOutput() }, port, writeManagedSlidesFile);
    expect(result.stderr).toBe('');
    const report: SlidesCliDiffReport = JSON.parse(result.stdout);
    expect([report.from.versionNumber, report.from.origin, report.to.versionNumber, report.to.origin])
      .toEqual([2, 'codegen', 4, 'edit']);
    expect(report.manualEdits).toEqual({ readable: true, changes: [
      { section: 'targets', slideKey: 'overview', editKey: 'headline', change: 'added',
        after: { kind: 'text', editKey: 'headline', translation: { dx: -0.26, dy: 0 } } },
      { section: 'targets', slideKey: 'details', editKey: 'body', change: 'added',
        after: { kind: 'text', editKey: 'body', content: 'The solar wind takes two to seven days.' } },
    ] });
    expect(report.file?.locator).toBe('conversation:/slides-diffs/presentation-test/deck-v2-v4.diff');
    const unified = await readFile(path.join(diffOutput().root, 'deck-v2-v4.diff'), 'utf8');
    expect(unified.split('\n')[0]).toMatch(/^--- deck\.js \(version 2, codegen, /u);
    // Agent 写的部分一行没动，改动只在 compose 里新增的 manualEdits。
    expect(unified).not.toMatch(/^[-+].*Agent 写的说明/mu);
    expectHunksMatch(unified, sources[1], sources[3]);
    expect(unified.split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')))
      .toHaveLength(report.addedLines);
  });

  it('不给版本时对比当前版和它的上一版；Agent 改源码也同样逐行可查', async () => {
    const latest = JSON.parse((await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck',
      contextLines: 0, includeIdentityMarkers: false, output: diffOutput() }, port, writeManagedSlidesFile)).stdout) as SlidesCliDiffReport;
    expect([latest.from.versionNumber, latest.to.versionNumber]).toEqual([3, 4]);
    expect(latest.manualEdits.readable && latest.manualEdits.changes.map(change => `${change.slideKey}/${change.change}`))
      .toEqual(['details/added']);

    const agentEdit = JSON.parse((await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck',
      toVersion: 2, contextLines: 1, includeIdentityMarkers: false, output: diffOutput() }, port, writeManagedSlidesFile)).stdout) as SlidesCliDiffReport;
    expect([agentEdit.addedLines, agentEdit.removedLines, agentEdit.hunkCount]).toEqual([1, 1, 1]);
    expect(agentEdit.manualEdits).toEqual({ readable: true, changes: [] });
    expectHunksMatch(await readFile(path.join(diffOutput().root, 'deck-v1-v2.diff'), 'utf8'), sources[0], sources[1]);
  });

  it('编辑器第一次保存加的身份标记默认不算改动，要逐字核对时再带上', async () => {
    const anchored = anchorAuthoringSource(sources[3]);
    expect(anchored).toMatch(/\/\*@slides-id:a[a-f0-9]{16}\*\//u);
    await save(anchored, 'edit');
    const omitted = JSON.parse((await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck',
      contextLines: 3, includeIdentityMarkers: false, output: diffOutput() }, port, writeManagedSlidesFile)).stdout) as SlidesCliDiffReport;
    expect([omitted.identityMarkers, omitted.changed, omitted.file]).toEqual(['omitted', false, null]);
    expect(omitted.manualEdits).toEqual({ readable: true, changes: [] });

    const included = JSON.parse((await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck',
      contextLines: 0, includeIdentityMarkers: true, output: diffOutput() }, port, writeManagedSlidesFile)).stdout) as SlidesCliDiffReport;
    expect([included.identityMarkers, included.changed]).toEqual(['included', true]);
    expectHunksMatch(await readFile(path.join(diffOutput().root, 'deck-v4-v5.diff'), 'utf8'), sources[3], anchored);
  });

  it('两版源码相同时不写文件；点名不存在的版本时报错并列出还在的版本', async () => {
    await save(sources[3], 'edit');
    const same = JSON.parse((await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck',
      contextLines: 3, includeIdentityMarkers: false, output: diffOutput() }, port, writeManagedSlidesFile)).stdout) as SlidesCliDiffReport;
    expect([same.changed, same.file, same.hunkCount]).toEqual([false, null, 0]);

    const missing = await executeSlidesCliDiffCommand({ kind: 'diff', presentationId: 'deck', fromVersion: 9,
      contextLines: 3, includeIdentityMarkers: false, output: diffOutput() }, port, writeManagedSlidesFile);
    expect(missing.exitCode).toBe(3);
    expect(missing.stderr).toBe('slides.cli.version_unavailable: --from-version 9 is not a saved version. '
      + 'Saved versions: 1, 2, 3, 4, 5. Run history to see them with their origin.\n');
  });
});

/** 每个 hunk 的旧侧行（空格与 -）必须正是旧源码在起点处的原文，新侧（空格与 +）同理。 */
function expectHunksMatch(unified: string, before: string, after: string): void {
  const oldLines = before.split('\n');
  const newLines = after.split('\n');
  const lines = unified.split('\n');
  let hunks = 0;
  for (let index = 0; index < lines.length; index++) {
    const header = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/u.exec(lines[index]);
    if (!header) continue;
    hunks++;
    const [oldStart, oldCount, newStart, newCount] = header.slice(1).map(Number);
    const body: string[] = [];
    for (let cursor = index + 1; cursor < lines.length && /^[ +-]/u.test(lines[cursor]) && !lines[cursor].startsWith('@@'); cursor++) {
      body.push(lines[cursor]);
    }
    const oldSide = body.filter(line => !line.startsWith('+')).map(line => line.slice(1));
    const newSide = body.filter(line => !line.startsWith('-')).map(line => line.slice(1));
    expect(oldSide).toEqual(oldLines.slice(Math.max(oldStart - 1, 0), Math.max(oldStart - 1, 0) + oldCount));
    expect(newSide).toEqual(newLines.slice(Math.max(newStart - 1, 0), Math.max(newStart - 1, 0) + newCount));
    expect([oldSide.length, newSide.length]).toEqual([oldCount, newCount]);
  }
  expect(hunks).toBeGreaterThan(0);
}
