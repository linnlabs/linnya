import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import JSZip from 'jszip';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPersistedWorkspaceVfsNode } from 'src/features/workspace/vfs';
import { unpackViewBlock } from '../../renderer/features/documentRuntime/functions/unpackViewBlock';
import { createPptCoordinator, type PptCoordinator } from '@plugin/slides/backend-coordinator';
import type {
  PluginDocumentImageAsset,
  PluginDocumentImageAssetRuntimePort,
} from '@plugin/backend/documentImageAsset';
import type {
  PluginDocumentSvgAsset,
  PluginDocumentSvgAssetRuntimePort,
} from '@plugin/backend/documentSvgAsset';
import {
  getDefaultSandboxService,
  installDefaultSandboxRunner,
} from 'src/features/sandbox/sandboxCompositionRoot.js';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner.js';
import { pptComposeProfile } from '@plugin/slides/backend-sandbox';
import { admitSvgGraphic } from '../engine/svgGraphic/admission/admitSvgGraphic';
import {
  disposeTestPptCoordinator,
  installPresentationSchemas as installSchemas,
  watchHistoryMaintenanceFailures,
} from './helpers/ppt-coordinator-harness';
import { createInProcessPresentationBuildExecution } from '../features/presentationBuildExecution';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';

interface PresentationDocumentRow {
  readonly deck_spec_json: string;
}

const ONE_BY_ONE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFeAL+zE9p4QAAAABJRU5ErkJggg==',
  'base64'
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPresentationDocumentRow(value: unknown): value is PresentationDocumentRow {
  return isRecord(value) && typeof value.deck_spec_json === 'string';
}

function readPresentationDocument(db: Database.Database, nodeId: string): PresentationDocumentRow {
  const row = db
    .prepare('SELECT deck_spec_json FROM presentation_documents WHERE node_id = ?')
    .get(nodeId);
  if (!isPresentationDocumentRow(row)) {
    throw new Error(`presentation document not found in test: ${nodeId}`);
  }
  return row;
}

function readFirstImageSource(deckSpecJson: string): unknown {
  return readFirstElement(deckSpecJson).src;
}

function readFirstElement(deckSpecJson: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(deckSpecJson);
  if (!isRecord(parsed) || !Array.isArray(parsed.slides)) {
    throw new Error('invalid persisted deck spec in test: missing slides');
  }
  const firstSlide = parsed.slides[0];
  if (
    !isRecord(firstSlide) ||
    !isRecord(firstSlide.spec) ||
    !Array.isArray(firstSlide.spec.elements)
  ) {
    throw new Error('invalid persisted deck spec in test: missing first slide elements');
  }
  const firstElement = firstSlide.spec.elements[0];
  if (!isRecord(firstElement)) {
    throw new Error('invalid persisted deck spec in test: missing first element');
  }
  return firstElement;
}

describe('createPptCoordinator — image source resolver integration', () => {
  let db: Database.Database;
  let coordinator: PptCoordinator | undefined;
  let tempDir: string;

  beforeAll(watchHistoryMaintenanceFailures);

  beforeAll(() => {
    installDefaultSandboxRunner(createSandboxEvaluatorTestRunner());
    getDefaultSandboxService().registerProfile(pptComposeProfile, { replace: true });
  });

  afterAll(() => {
    getDefaultSandboxService().unregisterProfile(pptComposeProfile.id);
  });

  beforeEach(() => {
    // 该集成测试直接装配插件 backend，不经过真实 App composition；显式安装
    // 测试 publisher，避免绕过生产环境“Workspace 事实不得静默丢失”的门禁。
    installWorkspaceMutationPublisher(() => undefined);
    db = new Database(':memory:');
    installSchemas(db);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-ppt-assets-'));
  });

  afterEach(async () => {
    await disposeTestPptCoordinator(coordinator);
    coordinator = undefined;
    clearWorkspaceMutationPublisherForTesting();
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('首次编译接管图片，原文件删除后修改 deck 仍使用 presentation-owned asset', async () => {
    const imagePath = path.join(tempDir, 'generated.png');
    fs.writeFileSync(imagePath, ONE_BY_ONE_PNG);
    db.prepare(
      `
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `
    ).run('project-1', 'Test Project', 1, 1);

    const managedAssets = new Map<string, PluginDocumentImageAsset>();
    let localAdoptionCount = 0;
    let ownedReadCount = 0;
    let sourceAvailable = true;
    const documentImageAssetRuntime: PluginDocumentImageAssetRuntimePort = {
      async prepareImageBytes(input) {
        const asset = createTestDocumentImageAsset('asset-prepared', Buffer.from(input.bytes));
        managedAssets.set(asset.assetId, asset);
        return asset;
      },
      async adoptLocalImage(input) {
        localAdoptionCount += 1;
        const bytes = fs.readFileSync(input.sourcePath);
        const asset = createTestDocumentImageAsset('asset-owned', bytes);
        managedAssets.set(asset.assetId, asset);
        return asset;
      },
      async adoptImageBytes(input) {
        const asset = createTestDocumentImageAsset('asset-bytes', Buffer.from(input.bytes));
        managedAssets.set(asset.assetId, asset);
        return asset;
      },
      async describeOwnedImage(input) {
        const image = managedAssets.get(input.assetId);
        if (!image) throw new Error('Missing test image');
        return image;
      },
      async readOwnedImage(input) {
        ownedReadCount += 1;
        const asset = managedAssets.get(input.assetId);
        if (!asset) throw new Error(`test managed image not found: ${input.assetId}`);
        return asset;
      },
    };
    const conversationFilePathResolver = {
      resolveRelativePath: async ({
        conversationId,
        relativePath,
      }: {
        readonly conversationId: string;
        readonly relativePath: string;
      }) => {
        if (!sourceAvailable) {
          throw new Error('conversation source is no longer available');
        }
        expect(conversationId).toBe('conversation-1');
        expect(relativePath).toBe('generated-images/generated.png');
        return imagePath;
      },
    };
    coordinator = createPptCoordinator(db, {
      buildExecution: createInProcessPresentationBuildExecution(),
      documentImageAssetRuntime,
      conversationFilePathResolver: {
        resolveRelativePath: conversationFilePathResolver.resolveRelativePath,
      },
    });
    const source = [
      'const slide = createSlide();',
      'slide.add(createImage({ src: "generated-images/generated.png", width: 2, height: 2 }));',
      'compose({ title: "Conversation Image Deck", layout: "16x9", slides: [slide] });',
    ].join('\n');
    const context = { conversationId: 'conversation-1', projectId: 'project-1' };
    const result = await coordinator.getCodegenPresentationService().write({ source }, context);
    const firstDocument = readPresentationDocument(db, result.presentationId);

    expect(readFirstImageSource(firstDocument.deck_spec_json)).toBe(
      'generated-images/generated.png'
    );
    expect(localAdoptionCount).toBe(1);
    expect(
      db
        .prepare(
          `
      SELECT asset_id FROM presentation_image_bindings
      WHERE presentation_id = ? AND source_identity = ?
    `
        )
        .get(result.presentationId, 'conversation:generated-images/generated.png')
    ).toEqual({ asset_id: 'asset-owned' });

    fs.unlinkSync(imagePath);
    sourceAvailable = false;
    const updatedSource = source.replace('Conversation Image Deck', 'Edited Image Deck');
    await coordinator
      .getCodegenPresentationService()
      .write(
        { presentation_id: result.presentationId, source: updatedSource },
        { conversationId: 'conversation-1', projectId: 'project-1' }
      );
    const updatedDocument = readPresentationDocument(db, result.presentationId);

    expect(readFirstImageSource(updatedDocument.deck_spec_json)).toBe(
      'generated-images/generated.png'
    );
    expect(localAdoptionCount).toBe(1);
    expect(ownedReadCount).toBe(1);

    // 编辑器只读取绑定与身份；同一修订的 PPTX 导出仍保留原始编码字节。
    const view = await coordinator.readViewSnapshot({ nodeId: result.presentationId, knownHashes: [] });
    expect(view.formatVersion).toBe(4);
    const contents = await Promise.all(view.blocks.map(block => unpackViewBlock(block.value)));
    expect(JSON.stringify(contents)).toContain('"type":"managed"');
    expect(JSON.stringify(contents)).not.toContain('base64,');
    expect(ownedReadCount).toBe(1);
    const archive = await JSZip.loadAsync((await coordinator.export(result.presentationId)).buffer);
    const media = await Promise.all(archive.file(/^ppt\/media\/.*\.png$/).map(file => file.async('nodebuffer')));
    expect(media.some(bytes => bytes.equals(ONE_BY_ONE_PNG))).toBe(true);

    const history = coordinator.history;
    if (!history) throw new Error('Production coordinator must expose history');
    const before = history.list(result.presentationId);
    const target = before[before.length - 1];
    const preview = await history.preview(result.presentationId, target.versionId);
    expect(preview.slides).toHaveLength(1);
    expect(history.list(result.presentationId)).toEqual(before);
    expect(readPresentationDocument(db, result.presentationId)).toEqual(updatedDocument);
    const restored = await history.restore({ documentId: result.presentationId,
      versionId: target.versionId, expectedCurrentVersionId: before[0].versionId });
    expect(restored.order).toBe(before[0].order + 1);
    expect(restored.versionId).not.toBe(target.versionId);
    expect(readPresentationDocument(db, result.presentationId)).toEqual(firstDocument);
    await expect(history.restore({ documentId: result.presentationId,
      versionId: target.versionId, expectedCurrentVersionId: before[0].versionId }))
      .rejects.toMatchObject({ code: 'version_conflict' });
    expect(localAdoptionCount).toBe(1); // 历史预览和恢复不下载、不重新接管已经删除的原图。
  });

  it('重复写入成功源码不占版本，真正改动仍可恢复', async () => {
    db.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('p', 'History', 1, 1);
    coordinator = createPptCoordinator(db, { buildExecution: createInProcessPresentationBuildExecution() });
    const service = coordinator.getCodegenPresentationService();
    const history = coordinator.history;
    if (!history) throw new Error('Missing history');
    const context = { projectId: 'p', conversationId: 'writer' };
    const source = 'const slide = createSlide();\ncompose({ title: "First", slides: [slide] });';
    const first = await service.write({ source }, context);
    const presentation_id = first.presentationId;
    const before = history.list(presentation_id);
    const repeated = await service.write({ presentation_id, source }, context);
    expect(history.list(presentation_id)).toEqual(before);
    expect(repeated).toMatchObject({ buildStatus: 'ready', changed: false, versionId: first.versionId, versionNumber: 1 });
    await expect(service.write({ presentation_id, source, expected_source_key: 'compiled:stale' }, context))
      .rejects.toMatchObject({ errorCode: 9 });
    // 页面相同而标题变化，仍是一次真实的文档修改。
    const second = await service.write({ presentation_id, source: source.replace('First', 'Second') }, context);
    expect(second.versionNumber).toBe(2);
    const restored = await history.restore({ documentId: presentation_id, versionId: first.versionId, expectedCurrentVersionId: second.versionId });
    expect(restored).toMatchObject({ order: 3, restoredFrom: { versionId: first.versionId } });
    await service.write({ presentation_id, source: source.replace('\n', '\r\n') }, context);
    expect(history.list(presentation_id)[0]).toEqual(restored);
  });

  it('已有稿件按实际正文修改时间同步草稿、节点与快照，重试相同源码不推进时间', async () => {
    db.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('p', 'Draft', 1, 1);
    coordinator = createPptCoordinator(db, { buildExecution: createInProcessPresentationBuildExecution() });
    const service = coordinator.getCodegenPresentationService();
    const context = { projectId: 'p', conversationId: 'writer' };
    const source = 'const slide = createSlide();\ncompose({ title: "First", slides: [slide] });';
    const first = await service.write({ source }, context);
    const presentation_id = first.presentationId;
    const broken = 'interface Broken { x: number; }\n' + source;
    const fixed = source.replace('First', 'Fixed');
    const clock = vi.spyOn(Date, 'now');
    const write = (text: string, time: number) => {
      clock.mockReturnValue(time);
      return service.write({ presentation_id, source: text }, context);
    };
    function expectProjection(text: string, updatedAt: number) {
      expect(readPersistedWorkspaceVfsNode(db, presentation_id)?.updated_at).toBe(updatedAt);
      expect(db.prepare('SELECT text, updated_at FROM workspace_node_text_snapshots WHERE node_id = ?')
        .get(presentation_id)).toEqual({ text, updated_at: updatedAt });
    }

    try {
      const start = Date.now();
      const failed = await write(broken, start + 1000);
      expect(failed).toMatchObject({
        changed: true, buildStatus: 'draft', versionId: first.versionId,
        draftStatus: { updatedAt: start + 1000 }, buildFailure: { draftSaved: true },
      });
      expectProjection(broken, start + 1000);

      const retried = await write(broken.replaceAll('\n', '\r\n'), start + 2000);
      expect(retried).toMatchObject({
        changed: false, buildStatus: 'draft', versionId: first.versionId, structuredPatch: [],
        draftStatus: { updatedAt: start + 1000 }, buildFailure: { code: 'slides.codegen.typecheck' },
      });
      expectProjection(broken, start + 1000);

      const revised = broken.replace('Broken', 'StillBroken');
      expect(await write(revised, start + 3000)).toMatchObject({
        changed: true, buildStatus: 'draft', versionId: first.versionId, draftStatus: { updatedAt: start + 3000 },
      });
      expectProjection(revised, start + 3000);

      const saved = await write(fixed, start + 4000);
      expect(saved).toMatchObject({ changed: true, buildStatus: 'ready', versionNumber: 2 });
      expectProjection(fixed, start + 4000);
      expect(await write(fixed, start + 5000)).toMatchObject({
        changed: false, buildStatus: 'ready', versionId: saved.versionId,
      });
      expectProjection(fixed, start + 4000);
    } finally {
      clock.mockRestore();
    }
  });

  it('历史重放使用当时注入的主题，而不是该次输出或当前主题', async () => {
    db.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('theme-p', 'Theme', 1, 1);
    coordinator = createPptCoordinator(db, { buildExecution: createInProcessPresentationBuildExecution() });
    const service = coordinator.getCodegenPresentationService();
    const context = { projectId: 'theme-p', conversationId: 'theme-c' };
    const base = await service.write({ source: 'compose({ title: "Base", theme: {colors: {accent1: "#112233"}}, slides: [createSlide()] });' }, context);
    const source = [
      'const slide = createSlide();',
      'slide.add(createText({ content: DECK_DESIGN.palette.accent1 ?? "missing", width: 4, height: 1 }));',
      'compose({ title: "Changed theme", theme: {colors: {accent1: "#445566"}}, slides: [slide] });',
    ].join('\n');
    const target = await service.write({ presentation_id: base.presentationId, source }, context);
    const expected = readPresentationDocument(db, base.presentationId);
    expect(readFirstElement(expected.deck_spec_json).content).toBe('#112233');
    await service.write({ presentation_id: base.presentationId, source: source.replace('Changed theme', 'Later') }, context);
    const history = coordinator.history;
    if (!history) throw new Error('Missing history');
    const preview = await history.preview(base.presentationId, target.versionId);
    expect(preview.slides[0].elements).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'text',
      paragraphs: expect.arrayContaining([expect.objectContaining({ runs: expect.arrayContaining([expect.objectContaining({ text: '#112233' })]) })]),
    })]));
    await history.restore({ documentId: base.presentationId, versionId: target.versionId,
      expectedCurrentVersionId: history.list(base.presentationId)[0].versionId });
    expect(readPresentationDocument(db, base.presentationId)).toEqual(expected);
  });

  it('Agent inline SVG 经 admission/ownership 后可预览并原生写入 PPTX', async () => {
    db.prepare(
      `
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `
    ).run('project-svg', 'SVG Project', 1, 1);
    const svgAssets = new Map<string, PluginDocumentSvgAsset>();
    const documentSvgAssetRuntime: PluginDocumentSvgAssetRuntimePort = {
      async adoptCanonicalSvg(input) {
        const asset: PluginDocumentSvgAsset = {
          assetId: 'owned-svg-asset-1',
          mediaType: 'image/svg+xml',
          byteLength: Buffer.byteLength(input.canonicalSvg, 'utf8'),
          sha256: input.contentHash,
          canonicalSvg: input.canonicalSvg,
        };
        svgAssets.set(asset.assetId, asset);
        return asset;
      },
      async readOwnedSvg(input) {
        const asset = svgAssets.get(input.assetId);
        if (!asset) throw new Error('test owned SVG not found');
        return asset;
      },
    };
    coordinator = createPptCoordinator(db, {
      buildExecution: createInProcessPresentationBuildExecution(),
      documentSvgAssetRuntime,
      svgGraphicFallbackRasterizer: {
        async rasterizeSvgGraphic() {
          return {
            pngBytes: Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X0Y5WQAAAABJRU5ErkJggg==',
              'base64',
            ),
            widthPx: 1,
            heightPx: 1,
          };
        },
      },
    });
    const inlineSvg = '<svg viewBox="0 0 100 50"><path d="M0 25L100 25" stroke="#2563EB" stroke-width="4"/></svg>';
    const canonicalSvg = admitSvgGraphic(inlineSvg).canonicalSvg;
    const source = [
      'const slide = createSlide();',
      `slide.add(createSvgGraphic({ source: ${JSON.stringify(inlineSvg)}, width: 6, height: 3, altText: "蓝色流程线" }));`,
      'compose({ title: "Owned SVG Deck", layout: "16x9", slides: [slide] });',
    ].join('\n');

    const result = await coordinator.getCodegenPresentationService().write(
      { source },
      { conversationId: 'conversation-svg', projectId: 'project-svg' },
    );
    expect(result.buildFailure).toBeUndefined();
    expect(result).toMatchObject({ buildStatus: 'ready' });
    const document = readPresentationDocument(db, result.presentationId);
    const element = readFirstElement(document.deck_spec_json);

    expect(element).toEqual(expect.objectContaining({
      type: 'svgGraphic',
      asset: expect.objectContaining({ kind: 'owned_svg' }),
      altText: '蓝色流程线',
    }));
    expect(document.deck_spec_json).not.toContain('<svg');
    expect(db.prepare(
      'SELECT COUNT(*) AS count FROM presentation_svg_graphic_bindings WHERE presentation_id = ?',
    ).get(result.presentationId)).toEqual({ count: 1 });

    const renderModel = await coordinator.getRenderModel(result.presentationId);
    expect(renderModel.slides[0].elements[0]).toEqual(expect.objectContaining({
      kind: 'svgGraphic',
      canonicalSvg,
      altText: '蓝色流程线',
    }));

    const exported = await coordinator.export(result.presentationId);
    const zip = await JSZip.loadAsync(exported.buffer);
    const svgPart = Object.keys(zip.files).find(name => name.endsWith('.svg'));
    expect(svgPart).toBeDefined();
    expect(await zip.file(svgPart ?? '')?.async('text')).toBe(canonicalSvg);
  });

  it('首次 deck.js 编译失败仍创建可见 VFS 文档，并在修复后恢复 ready', async () => {
    db.prepare(
      `
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `
    ).run('project-draft', 'Draft Project', 1, 1);
    coordinator = createPptCoordinator(db, {
      buildExecution: createInProcessPresentationBuildExecution(),
    });
    const source = 'interface Broken { x: number; }';

    const created = await coordinator.getCodegenPresentationService().write(
      { source },
      {
        conversationId: 'conversation-draft',
        projectId: 'project-draft',
        requestedTitle: 'broken.slides',
      }
    );

    expect(created).toMatchObject({
      type: 'create',
      buildStatus: 'draft',
      buildFailure: {
        code: 'slides.codegen.typecheck',
        draftSaved: true,
      },
    });
    expect(
      db.prepare('SELECT type, name FROM workspace_nodes WHERE id = ?').get(created.presentationId)
    ).toEqual({ type: 'presentation', name: 'broken.slides' });
    expect(
      db.prepare('SELECT deck_source FROM presentation_drafts WHERE node_id = ?')
        .get(created.presentationId)
    ).toEqual({ deck_source: source });
    expect(
      db.prepare('SELECT text FROM workspace_node_text_snapshots WHERE node_id = ?')
        .get(created.presentationId)
    ).toEqual({ text: source });
    await expect(coordinator.getDocumentBuildState(created.presentationId)).resolves.toMatchObject({
      state: 'draft',
      draftStatus: { errorKind: 'slides.codegen.typecheck' },
    });
    await expect(coordinator.getPreview(created.presentationId)).rejects.toThrow(
      'unresolved deck.js draft'
    );

    const fixedSource = [
      'const slide = createSlide();',
      'slide.add(createText("Fixed"));',
      'compose({ title: "Fixed", layout: "16x9", slides: [slide] });',
    ].join('\n');
    const repaired = await coordinator.getCodegenPresentationService().write(
      { presentation_id: created.presentationId, source: fixedSource },
      { conversationId: 'conversation-draft', projectId: 'project-draft' }
    );

    expect(repaired.buildStatus).toBe('ready');
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM presentation_drafts WHERE node_id = ?')
        .get(created.presentationId)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT text FROM workspace_node_text_snapshots WHERE node_id = ?')
        .get(created.presentationId)
    ).toEqual({ text: fixedSource });
    await expect(coordinator.getDocumentBuildState(created.presentationId)).resolves.toMatchObject({
      state: 'ready',
      sourceHash: expect.stringMatching(/^[0-9a-f]{64}$/u),
      versionNumber: 2,
    });
    await expect(coordinator.getPreview(created.presentationId)).resolves.toMatchObject({
      title: 'Fixed',
      versionNumber: 2,
    });
  });

  it('首次 draft 持久化失败时回滚文件树可见性与 Slides 自有记录', async () => {
    db.prepare(
      `
      INSERT INTO projects (id, name, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `
    ).run('project-rollback', 'Rollback Project', 1, 1);
    db.exec(`
      CREATE TRIGGER reject_presentation_draft
      BEFORE INSERT ON presentation_drafts
      BEGIN
        SELECT RAISE(ABORT, 'forced draft failure');
      END;
    `);
    coordinator = createPptCoordinator(db, {
      buildExecution: createInProcessPresentationBuildExecution(),
    });

    await expect(coordinator.getCodegenPresentationService().write(
      { source: 'interface Broken { x: number; }' },
      {
        conversationId: 'conversation-rollback',
        projectId: 'project-rollback',
        requestedTitle: 'rollback.slides',
      }
    )).rejects.toMatchObject({
      failure: {
        code: 'slides.persistence.draft_failed',
        draftSaved: false,
      },
    });

    expect(
      db.prepare('SELECT COUNT(*) AS count FROM workspace_nodes WHERE deleted_at IS NULL').get()
    ).toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM presentation_documents').get())
      .toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM presentation_revisions').get())
      .toEqual({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM presentation_drafts').get())
      .toEqual({ count: 0 });
  });
});

function createTestDocumentImageAsset(assetId: string, bytes: Buffer): PluginDocumentImageAsset {
  return {
    assetId,
    mediaType: 'image/png',
    byteLength: bytes.byteLength,
    width: 1,
    height: 1,
    displayWidth: 1, displayHeight: 1,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    dataUri: `data:image/png;base64,${bytes.toString('base64')}`,
  };
}
