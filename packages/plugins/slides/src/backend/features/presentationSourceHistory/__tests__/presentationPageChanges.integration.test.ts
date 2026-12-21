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
  PresentationRevisionScope,
} from '../index';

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
  });

  afterEach(() => {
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
