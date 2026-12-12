import Database from 'better-sqlite3';
import { beforeAll, expect, it } from 'vitest';
import { pptComposeProfile } from '@plugin/slides/backend-sandbox';
import type { SlidesManualEditCommandOperation } from '@plugin/slides/shared';
import { getDefaultSandboxService, installDefaultSandboxRunner } from 'src/features/sandbox/sandboxCompositionRoot.js';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner.js';
import {
  clearWorkspaceMutationPublisherForTesting,
  installWorkspaceMutationPublisher,
} from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { PRESENTATION_MANUAL_EDIT_SCHEMAS } from '../features/presentationManualEditing';
import { PresentationRepository } from '../persistence/repositories/PresentationRepository';
import {
  createAgentPathCoordinator,
  disposeTestPptCoordinator,
  installPresentationSchemas,
  watchHistoryMaintenanceFailures,
} from './helpers/ppt-coordinator-harness';

// 每页各有一个独立的页脚。用 inspect 的源码范围查询核对定位，避免依赖字号诊断阈值。
const pages = Array.from({ length: 16 }, (_, index) => `page${index + 1}`);
const source = pages.map(name => `// ${name}
const ${name} = createSlide({ slideKey: '${name}' });
${name}.add(createText({ editKey: 'foot', content: '${name}', fontSize: 12 }));`).join('\n\n\n')
  + `\ncompose({ title: 'Source positions', slides: [${pages.join(', ')}] });`;

beforeAll(watchHistoryMaintenanceFailures);

it('20 轮新增、删除、复制、后移、删除副本后，源码和各页 inspect 行号逐轮还原', async () => {
  const db = new Database(':memory:');
  installDefaultSandboxRunner(createSandboxEvaluatorTestRunner());
  getDefaultSandboxService().registerProfile(pptComposeProfile, { replace: true });
  installWorkspaceMutationPublisher(() => undefined);
  installPresentationSchemas(db);
  for (const ddl of PRESENTATION_MANUAL_EDIT_SCHEMAS) db.exec(ddl);
  db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)').run('p', 'Test', 1, 1);
  const coordinator = createAgentPathCoordinator(db, 'unused.png');
  try {
    const repository = new PresentationRepository(db);
    const written = await coordinator.getCodegenPresentationService().write(
      { source }, { projectId: 'p', conversationId: 'test', requestedTitle: 'positions.slides' },
    );
    expect(written.buildStatus).toBe('ready');
    const documentId = written.presentationId;

    async function current() {
      const saved = await repository.getPresentation(documentId);
      if (!saved) throw new Error('Missing saved presentation');
      return saved;
    }

    async function edit(operation: SlidesManualEditCommandOperation) {
      const saved = await current();
      const result = await coordinator.submitManualEdit({
        commandId: crypto.randomUUID(), documentId, operation,
        expectedBase: { revisionId: saved.currentRevisionId, revision: saved.currentRevision, sourceHash: saved.sourceHash },
      });
      expect(result).toMatchObject({ status: 'committed', revision: saved.currentRevision + 1 });
    }

    async function inspectLines() {
      const saved = await current();
      const inspection = await coordinator.inspectPresentation({
        presentationId: documentId, selection: { kind: 'all' }, includeHeuristics: false,
        focus: [{ startLine: 1, endLine: saved.deckSource.split('\n').length }],
      });
      expect(inspection.versionId).toBe(saved.currentRevisionId);
      const focus = inspection.feedback.focus;
      if (!focus) throw new Error('Missing inspection focus');
      return focus.nodes.map(({ sourceRef }) => sourceRef);
    }

    const initial = await inspectLines();
    expect(initial).toMatchObject(pages.map((_, index) => ({ kind: 'direct_creation', slideNumber: index + 1 })));
    for (let round = 1; round <= 20; round++) {
      await edit({ op: 'insert_blank_slide', index: 2 });
      await edit({ op: 'delete_slide', index: 2 });
      await edit({ op: 'duplicate_slide', index: 1 });
      await edit({ op: 'move_slide', index: 2, toIndex: 3 });
      await edit({ op: 'delete_slide', index: 3 });
      expect(await inspectLines(), `第 ${round} 轮源码定位`).toEqual(initial);
      expect((await current()).deckSource, `第 ${round} 轮保存的源码`).toBe(source);
    }
  } finally {
    await disposeTestPptCoordinator(coordinator);
    getDefaultSandboxService().unregisterProfile(pptComposeProfile.id);
    clearWorkspaceMutationPublisherForTesting();
    db.close();
  }
}, 30_000);
