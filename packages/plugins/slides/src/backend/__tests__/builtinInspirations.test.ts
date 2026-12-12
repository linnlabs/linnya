import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import * as z from 'zod';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DirectionDeclarationSchema } from '@plugin/slides/shared/designDirection';
import type { PptCoordinator } from '@plugin/slides/backend-coordinator';
import { pptComposeProfile } from '@plugin/slides/backend-sandbox';
import {
  getDefaultSandboxService,
  installDefaultSandboxRunner,
} from 'src/features/sandbox/sandboxCompositionRoot.js';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner.js';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { classifyDiagnosticPriority } from '../engine/quality/definitions';
import { readInspirations } from '../features/designInspirations';
import { composedSlideKeys } from './helpers/inspect-deck-source';
import {
  createAgentPathCoordinator,
  disposeTestPptCoordinator,
  installPresentationSchemas,
  watchHistoryMaintenanceFailures,
} from './helpers/ppt-coordinator-harness';

/**
 * 内置灵感的业务回归：Agent 拿到的样张会被照着改，所以样张本身必须是一份合格的稿子。
 * 按 Agent 写稿的真实链路走：write 建稿 → 编译、接管图片与 SVG → inspect。
 * - 建稿成功，没有 P0 / P1，字号不低于阅读方式下限；
 * - 顶部的 direction 声明穿过编译，编号、版本与元数据一致，且全稿贯彻（没有 direction_* 发现）；
 * - 元数据里的每种封面写法都对应样张里真实存在的一页。
 * 不做截图快照：版式好坏由造灵感时的渲染与用户看缩略图决定。
 */
const INSPIRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../resources/inspirations',
);

const inspirations = await readInspirations(INSPIRATIONS_DIR);

describe('内置灵感', () => {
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
    installWorkspaceMutationPublisher(() => undefined);
    db = new Database(':memory:');
    installPresentationSchemas(db);
    db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('project-1', 'Inspirations', 1, 1);
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'linnya-inspiration-'));
  });

  afterEach(async () => {
    await disposeTestPptCoordinator(coordinator);
    coordinator = undefined;
    clearWorkspaceMutationPublisherForTesting();
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('至少有一个，编号不重复', () => {
    const ids = inspirations.map(entry => entry.meta.id);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const { meta, sample } of inspirations) {
    it(`${meta.id}：样张按 Agent 的写稿链路建稿成功，没有阻断级问题，方向声明与元数据一致且全稿贯彻`, async () => {
      // 占位图用真实照片的尺寸：清晰度检查按可见像素算，1×1 的图会被当成糊图。
      const placeholder = path.join(tempDir, 'placeholder.png');
      await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#808080' } }).png().toFile(placeholder);
      coordinator = createAgentPathCoordinator(db, placeholder);

      const written = await coordinator.getCodegenPresentationService().write(
        { source: sample },
        { conversationId: 'conversation-1', projectId: 'project-1', requestedTitle: `${meta.id}.slides` },
      );
      expect(written.buildFailure, `${meta.id} 样张建稿失败`).toBeUndefined();
      expect(written).toMatchObject({ buildStatus: 'ready' });

      const inspection = await coordinator.inspectPresentation({
        presentationId: written.presentationId,
        selection: { kind: 'all' },
        maxSlides: 20,
        includeHeuristics: false,
      });
      const findings = inspection.feedback.findings;
      const blocking = findings
        .filter(finding => ['P0', 'P1'].includes(classifyDiagnosticPriority(finding)))
        .map(finding => `${classifyDiagnosticPriority(finding)} ${finding.code} 第 ${finding.slides.join(',')} 页`);
      expect(blocking, `${meta.id} 样张有阻断级问题`).toEqual([]);
      expect(findings.filter(finding => finding.code === 'font_size_below_floor').map(finding => finding.slides)).toEqual([]);
      const offDirection = findings
        .filter(finding => finding.code.startsWith('direction_'))
        .map(finding => `${finding.code} 第 ${finding.slides.join(',')} 页`);
      expect(offDirection, `${meta.id} 样张没有贯彻自己的方向声明`).toEqual([]);

      const deck = readDeckSpec(db, written.presentationId);
      const direction = DirectionDeclarationSchema.parse(deck.theme?.direction);
      expect(direction.inspiration).toEqual({ id: meta.id, version: meta.version, cover: meta.covers[0]!.id });
      expect(direction.imagePalette).toEqual({ source: 'inspiration' });
      const slideKeys = await composedSlideKeys(`${meta.id}/sample.js`, sample);
      for (const cover of meta.covers) {
        expect(slideKeys, `${meta.id} 的封面写法 ${cover.id} 在样张里找不到 slideKey "${cover.slideKey}"`).toContain(cover.slideKey);
      }
    });
  }
});

const StoredDeckSpecSchema = z.object({
  theme: z.object({ direction: z.unknown().optional() }).loose().optional(),
}).loose();

function readDeckSpec(db: Database.Database, presentationId: string) {
  const row = z.object({ deck_spec_json: z.string() }).parse(
    db.prepare('SELECT deck_spec_json FROM presentation_documents WHERE node_id = ?').get(presentationId),
  );
  return StoredDeckSpecSchema.parse(JSON.parse(row.deck_spec_json));
}
