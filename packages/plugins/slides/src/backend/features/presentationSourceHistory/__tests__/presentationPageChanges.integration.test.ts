import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SandboxProfileRegistry } from 'src/features/sandbox/SandboxProfileRegistry';
import { SandboxService } from 'src/features/sandbox/SandboxService';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { CodegenDeckBuilder } from '../../../codegen/CodegenDeckBuilder';
import { pptComposeProfile } from '../../../sandbox/pptComposeProfile';
import { createInProcessPresentationBuildExecution } from '../../../features/presentationBuildExecution';
import { PresentationRepository } from '../../../persistence/repositories/PresentationRepository';
import { PRESENTATION_DOCUMENT_SCHEMAS } from '../../../persistence/schemas/presentation.schema';
import { PRESENTATION_IMAGE_BINDING_SCHEMAS } from '../../../persistence/schemas/presentationImageBinding.schema';
import { PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS } from '../../../persistence/schemas/presentationSvgGraphicBinding.schema';
import {
  PRESENTATION_HISTORY_SCHEMAS,
  PresentationHistoryRepository,
  PresentationHistoryRuntime,
  PresentationRevisionScope,
} from '../index';
import { PptPresentationQueryService } from '../../../engine/coordinator/PptPresentationQueryService';

interface PageFixture {
  readonly key: string;
  readonly title: string;
  readonly pageNumber: string;
  readonly chartValue?: number;
  readonly shapeColor?: string;
}

/** 生成真实 deck.js 源码；页码靠右、不写宽度，和内置灵感稿一样，位数变化时盒子也会变。 */
function deckSource(pages: readonly PageFixture[]): string {
  const lines: string[] = [];
  for (const [index, page] of pages.entries()) {
    const slide = `slide${index}`;
    lines.push(`const ${slide} = createSlide({ slideKey: '${page.key}' });`);
    lines.push(`const title${index} = createText({ editKey: 'title', content: '${page.title}', fontSize: 24 });`);
    lines.push(`title${index}.position = 'absolute'; title${index}.x = 1; title${index}.y = 1; title${index}.w = 6; title${index}.h = 1;`);
    lines.push(`${slide}.add(title${index});`);
    lines.push(`const number${index} = createText({ editKey: 'pageNumber', role: 'page-number', content: '${page.pageNumber}', right: 0.5, y: 5, fontSize: 10 });`);
    lines.push(`${slide}.add(number${index});`);
    if (page.chartValue !== undefined) {
      lines.push(`const chart${index} = createChart({ editKey: 'chart', chartType: 'bar', categories: ['Q1', 'Q2'], series: [{ name: 'Revenue', values: [${page.chartValue}, 20] }], position: 'absolute', x: 1, y: 2, width: 5, height: 3 });`);
      lines.push(`${slide}.add(chart${index});`);
    }
    if (page.shapeColor !== undefined) {
      lines.push(`const badge${index} = createShape({ editKey: 'badge', geometry: 'rect', fill: '${page.shapeColor}', position: 'absolute', x: 1, y: 2, width: 2, height: 1 });`);
      lines.push(`${slide}.add(badge${index});`);
    }
  }
  lines.push(`compose({ title: 'Page changes', slides: [${pages.map((_page, index) => `slide${index}`).join(', ')}] });`);
  return `${lines.join('\n')}\n`;
}

describe('页面变化说明用真实编译与保存结果判定', () => {
  let db: Database.Database;
  let history: PresentationHistoryRepository;
  let documents: PresentationRepository;
  let scope: PresentationRevisionScope;
  let builder: CodegenDeckBuilder;
  let runtime: PresentationHistoryRuntime;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const sql of [
      ...CORE_SCHEMAS,
      ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
      ...PRESENTATION_DOCUMENT_SCHEMAS,
      ...PRESENTATION_IMAGE_BINDING_SCHEMAS,
      ...PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS,
      ...PRESENTATION_HISTORY_SCHEMAS,
    ]) db.exec(sql);
    db.prepare('INSERT INTO projects(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('p', 'Test', 1, 1);
    db.prepare(`INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at)
      VALUES ('deck', 'p', 'presentation', 'Page changes', 1, 1)`).run();
    scope = new PresentationRevisionScope();
    history = new PresentationHistoryRepository(db);
    documents = new PresentationRepository(db, {
      recordRevisionContext: (doc, id) => history.recordContext(id, scope.readSourceTheme(), scope.read(doc)),
    });
    const profiles = new SandboxProfileRegistry();
    profiles.register(pptComposeProfile);
    builder = new CodegenDeckBuilder({
      presentationRepo: documents,
      sandbox: new SandboxService(profiles, createSandboxEvaluatorTestRunner()),
      engine: { assembleDeck: async () => Buffer.from('pptx') },
      buildExecution: createInProcessPresentationBuildExecution(),
    });
    const queries = new PptPresentationQueryService({
      parse: async () => { throw new Error('历史对比不解析 PPTX'); },
    });
    runtime = new PresentationHistoryRuntime({
      history, documents, scope,
      compile: input => builder.buildHistoricalDeckSpec(input),
      render: (documentId, version, deckSpec) => queries.getRenderModel(documentId, {
        id: version.versionId, nodeId: documentId, versionNumber: version.order, deckSpec,
        title: deckSpec.title, sourceKind: 'generated',
      }),
      assemble: async () => Buffer.from('pptx'), release: () => undefined, reportFailure: () => undefined,
    });
  });

  afterEach(async () => {
    await runtime.dispose();
    db.close();
  });

  async function save(source: string): Promise<void> {
    await scope.run('deck', async () => {
      const deckSpec = await builder.buildDeckSpecFromSource({ nodeId: 'deck', source });
      const current = await documents.getPresentation('deck');
      const options = { pptxBuffer: Buffer.from('pptx'), deckSource: source, origin: 'codegen' as const };
      if (!current) await documents.createPresentation('deck', deckSpec, options);
      else {
        await documents.commitPresentation('deck', deckSpec, {
          ...options,
          baseRevisionId: current.currentRevisionId,
          baseRevision: current.currentRevision,
        });
      }
    });
  }

  const changes = () => history.list('deck').map(row => row.change);

  /** 逐页对比的概要：每行的种类、两边页码，以及两边各圈出几处。 */
  async function compare(versionId: string) {
    const comparison = await runtime.compare('deck', versionId);
    return comparison && {
      selected: comparison.selected,
      rows: comparison.pages.map(row => {
        switch (row.kind) {
          case 'changed': return `${row.scope} ${row.before.pageNumber}→${row.after.pageNumber} 圈 ${row.before.marks.length}/${row.after.marks.length}`;
          case 'added': return `added ${row.after.pageNumber}`;
          case 'removed': return `removed ${row.before.pageNumber}`;
          default: return `${row.kind} ${row.beforePageNumber}→${row.afterPageNumber}`;
        }
      }),
      pages: comparison.pages,
    };
  }

  it('旧版与当前版本逐页对应：只圈改了内容的元素，没变的页不带画面；选当前版本时与上一版比', async () => {
    await save(deckSource([
      { key: 'cover', title: '封面', pageNumber: '1' },
      { key: 'body', title: '旧正文', pageNumber: '2', chartValue: 10 },
      { key: 'gone', title: '后来删掉', pageNumber: '3' },
      { key: 'closing', title: '结语', pageNumber: '4' },
    ]));
    const [first] = history.list('deck');
    expect(await runtime.compare('deck', first.versionId)).toBeNull();
    await save(deckSource([
      { key: 'cover', title: '封面', pageNumber: '1' },
      { key: 'inserted', title: '插页', pageNumber: '2' },
      { key: 'body', title: '新正文', pageNumber: '3', chartValue: 11 },
      { key: 'closing', title: '结语', pageNumber: '4' },
    ]));
    const [current] = history.list('deck');

    const older = await compare(first.versionId);
    expect(older).toMatchObject({
      selected: 'before',
      rows: ['same 1→1', 'added 2', 'content 2→3 圈 2/2', 'removed 3', 'same 4→4'],
    });
    const changed = older?.pages[2];
    if (changed?.kind !== 'changed') throw new Error('第 3 页应是改动');
    // 画面取自各自那一版；圈的是标题（文本框 x 1 y 1 宽 6 高 1）和图表，不含页码。
    expect(JSON.stringify(changed.before.slide)).toContain('旧正文');
    expect(JSON.stringify(changed.after.slide)).toContain('新正文');
    expect(changed.after.marks[0]).toMatchObject({ x: 1, w: 6 });
    expect(changed.after.marks[0].y).toBeGreaterThanOrEqual(1);
    expect(changed.after.marks[0].y + changed.after.marks[0].h).toBeLessThanOrEqual(2);
    expect(older?.pages[0]).toEqual({ kind: 'same', beforePageNumber: 1, afterPageNumber: 1 });

    expect(await compare(current.versionId)).toMatchObject({ selected: 'after', rows: older?.rows });
  }, 60_000);

  it('内容改动带得别的元素挪位时只圈内容，圈住折行后的全部文字；只有位置变化时圈挪动的元素；只改备注单独说明', async () => {
    const page = (captionY: number, title: string, notes = '') => `const slide = createSlide({ slideKey: 'body'${notes} });
const title = createText({ editKey: 'title', content: '${title}', fontSize: 24 });
title.position = 'absolute'; title.x = 1; title.y = 1; title.w = 3; title.h = 0.5; slide.add(title);
const caption = createText({ editKey: 'caption', content: '说明', fontSize: 12 });
caption.position = 'absolute'; caption.x = 1; caption.y = ${captionY}; caption.w = 6; caption.h = 1; slide.add(caption);
compose({ title: 'Marks', slides: [slide] });
`;
    // 每存一版就看“当前版本和上一版比”，即用户刚改完打开历史看到的内容。
    const saveAndCompare = async (source: string) => {
      await save(source);
      const row = (await compare(history.list('deck')[0].versionId))?.pages[0];
      if (row?.kind !== 'changed') throw new Error('这一页应有改动');
      return { scope: row.scope, before: row.before.marks, after: row.after.marks };
    };
    const longTitle = '标题改长以后在这个宽度里放不下一行';
    await save(page(2, '标题'));
    const edited = await saveAndCompare(page(3, longTitle));
    expect(edited).toMatchObject({ scope: 'content', before: [{ x: 1, w: 3 }], after: [{ x: 1, w: 3 }] });
    // 文本框只写了 0.5 英寸高，新标题要折行：圈住折行后的每一行，不停在文本框写的高度上。
    expect(edited.after[0].h).toBeGreaterThan(edited.before[0].h * 1.9);
    expect(edited.after[0].h).toBeGreaterThan(0.5);

    const moved = await saveAndCompare(page(4, longTitle));
    expect(moved).toMatchObject({ scope: 'content', before: [{ x: 1, w: 6 }], after: [{ x: 1, w: 6 }] });
    expect(moved.after[0].y - moved.before[0].y).toBeCloseTo(1);
    expect(await saveAndCompare(page(4, longTitle, ", notes: '讲到这里停一下'"))).toEqual({
      scope: 'notes', before: [], after: [],
    });
  }, 60_000);

  it('只在源码最前面加注释和常量、画面不变时记为整体改动', async () => {
    const source = deckSource([
      { key: 'cover', title: '封面', pageNumber: '1' },
      { key: 'body', title: '正文', pageNumber: '2' },
    ]);
    const prefixed = `// 顶部注释不改变画面\nconst topNote = '仅源码变化';\n${source}`;
    await save(source);
    await save(prefixed);

    expect(changes()[0]).toEqual({ kind: 'document' });
  });

  it('改一页文字并在其后插页，后面只有页码变化时不报改动，页码多一位也一样', async () => {
    await save(deckSource([
      { key: 'cover', title: '封面', pageNumber: '7' },
      { key: 'body', title: '旧正文', pageNumber: '8' },
      { key: 'closing', title: '结语', pageNumber: '9' },
    ]));
    await save(deckSource([
      { key: 'cover', title: '封面', pageNumber: '7' },
      { key: 'body', title: '新正文', pageNumber: '8' },
      { key: 'inserted', title: '插页', pageNumber: '9' },
      { key: 'closing', title: '结语', pageNumber: '10' },
    ]));

    expect(changes()[0]).toEqual({ kind: 'pages', changed: [2], added: [3], removedCount: 0 });
  });

  it('只改图表数值或只改一个颜色时，各报对应页改动', async () => {
    const basePages: readonly PageFixture[] = [
      { key: 'chartPage', title: '图表', pageNumber: '1', chartValue: 10 },
      { key: 'colorPage', title: '色块', pageNumber: '2', shapeColor: '#224466' },
    ];
    await save(deckSource(basePages));
    await save(deckSource([
      { ...basePages[0]!, chartValue: 11 },
      basePages[1]!,
    ]));
    expect(changes()[0]).toEqual({ kind: 'pages', changed: [1], added: [], removedCount: 0 });

    await save(deckSource([
      { ...basePages[0]!, chartValue: 11 },
      { ...basePages[1]!, shapeColor: '#AA5500' },
    ]));
    expect(changes()[0]).toEqual({ kind: 'pages', changed: [2], added: [], removedCount: 0 });
  }, 60_000);
});
