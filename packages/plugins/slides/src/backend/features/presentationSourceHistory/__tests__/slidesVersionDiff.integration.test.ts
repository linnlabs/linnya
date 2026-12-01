import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeckSpec } from '@plugin/slides/shared';
import { DocumentVersionDiffError } from 'src/domains/document-history';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { installWorkspaceMutationPublisher } from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import {
  activateSharedPptCoordinatorRuntime,
  deactivateSharedPptCoordinatorRuntime,
} from '../../../coordinator/sharedPptCoordinator';
import { slidesDocumentVersionDiffCapability } from '../../../documentHook/createSlidesDocumentHookRuntime';
import { PresentationRepository } from '../../../persistence/repositories/PresentationRepository';
import { PRESENTATION_DOCUMENT_SCHEMAS } from '../../../persistence/schemas/presentation.schema';
import { PRESENTATION_IMAGE_BINDING_SCHEMAS } from '../../../persistence/schemas/presentationImageBinding.schema';
import { PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS } from '../../../persistence/schemas/presentationSvgGraphicBinding.schema';
import { anchorAuthoringSource } from '../../../sandbox/authoringIdentity';
import { writeManualEditsToDeckSource } from '../../presentationManualEditing';
import {
  PRESENTATION_HISTORY_SCHEMAS,
  PresentationHistoryRepository,
  PresentationHistoryRuntime,
  PresentationRevisionScope,
} from '../index';

const noopMutationPublisher = () => undefined;

const BASE_SOURCE = `const overview = createSlide({ slideKey: "overview" });
overview.add(createText({ editKey: "headline", content: "Aurora" }));
compose({
  title: "Aurora",
  slides: [overview],
});
`;

describe('slidesDocumentVersionDiffCapability (real SQLite + RevisionScope)', () => {
  let db: Database.Database;
  let documents: PresentationRepository;
  let runtime: PresentationHistoryRuntime;
  let scope: PresentationRevisionScope;
  const deck: DeckSpec = { title: 'Aurora', slides: [], layout: '16x9' };

  beforeEach(async () => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const sql of [
      ...CORE_SCHEMAS,
      ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
      ...PRESENTATION_DOCUMENT_SCHEMAS,
      ...PRESENTATION_IMAGE_BINDING_SCHEMAS,
      ...PRESENTATION_SVG_GRAPHIC_BINDING_SCHEMAS,
      ...PRESENTATION_HISTORY_SCHEMAS,
    ]) {
      db.exec(sql);
    }
    installWorkspaceMutationPublisher(noopMutationPublisher);
    activateSharedPptCoordinatorRuntime();
    db.prepare('INSERT INTO projects(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('p', 'Test', 1, 1);
    db.prepare(`INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at)
      VALUES ('deck', 'p', 'presentation', 'Aurora', 1, 1)`).run();

    scope = new PresentationRevisionScope();
    const history = new PresentationHistoryRepository(db);
    documents = new PresentationRepository(db, {
      recordRevisionContext: (doc, id) => history.recordContext(id, scope.readSourceTheme(), scope.read(doc)),
    });
    runtime = new PresentationHistoryRuntime({
      history,
      documents,
      scope,
      compile: async () => deck,
      render: async () => ({
        version: 1,
        title: 'Aurora',
        slideSize: { widthPx: 1280, heightPx: 720 },
        slides: [],
        fonts: [],
      }),
      assemble: async () => Buffer.from('pptx'),
      release: () => undefined,
      reportFailure: () => undefined,
    });

    await save(BASE_SOURCE, 'codegen');
    await save(BASE_SOURCE.replace('"Aurora" }', '"Aurora Borealis" }'), 'codegen');
    const edited = writeManualEditsToDeckSource(
      anchorAuthoringSource(BASE_SOURCE.replace('"Aurora" }', '"Aurora Borealis" }')),
      {
        op: 'set_text_content',
        targetKind: 'text',
        target: { slideKey: 'overview', editKey: 'headline' },
        content: 'Polar Aurora',
      },
    ).source;
    await save(edited, 'edit');
  });

  afterEach(async () => {
    await deactivateSharedPptCoordinatorRuntime();
    await runtime.dispose();
    db.close();
  });

  async function save(source: string, origin: 'codegen' | 'edit'): Promise<void> {
    await scope.run('deck', async () => {
      const current = await documents.getPresentation('deck');
      const options = { pptxBuffer: Buffer.from('pptx'), deckSource: source };
      if (!current) await documents.createPresentation('deck', deck, { ...options, origin: 'codegen' });
      else {
        await documents.commitPresentation('deck', deck, {
          ...options,
          origin,
          baseRevisionId: current.currentRevisionId,
          baseRevision: current.currentRevision,
        });
      }
    });
  }

  it('preserves raw revisionKind, strips markers in normalized mode, and summarizes manual edits atomically', async () => {
    const context = { databaseService: { getDb: () => db } };
    const listSnapshot = await runtime.listRetainedForDiff('deck');
    expect(listSnapshot.versions.map(v => [v.order, v.revisionKind, v.isCurrent])).toEqual([
      [3, 'edit', true],
      [2, 'codegen', false],
      [1, 'codegen', false],
    ]);

    const capList = await slidesDocumentVersionDiffCapability.listRetained({
      documentId: 'deck',
      context,
    });
    expect(capList.versions.map(v => [v.order, v.revisionKind, v.isCurrent])).toEqual([
      [3, 'edit', true],
      [2, 'codegen', false],
      [1, 'codegen', false],
    ]);

    // 同一 PresentationRevisionScope 下与 compact 互斥串行。
    const [scopedPair] = await Promise.all([
      runtime.resolveAndReadDiffPair({
        documentId: 'deck',
        from: { kind: 'order', order: 2 },
        to: { kind: 'current' },
      }),
      runtime.compact('deck'),
    ]);
    expect(scopedPair.from.revisionKind).toBe('codegen');
    expect(scopedPair.to.revisionKind).toBe('edit');

    const pairResult = await slidesDocumentVersionDiffCapability.resolveAndReadDiffPair({
      documentId: 'deck',
      from: { kind: 'order', order: 2 },
      to: { kind: 'current' },
      mode: 'normalized',
      context,
    });

    expect(pairResult.from.revisionKind).toBe('codegen');
    expect(pairResult.to.revisionKind).toBe('edit');
    expect(pairResult.afterText).not.toContain('/*@slides-id:');
    expect(pairResult.domainSummary?.kind).toBe('slides.manual_edits.v1');
    expect(pairResult.domainSummary?.payload).toMatchObject({
      readable: true,
      hasUnresolvedDraft: false,
      changes: [{ section: 'targets', slideKey: 'overview', editKey: 'headline', change: 'added' }],
    });

    const rawPair = await slidesDocumentVersionDiffCapability.resolveAndReadDiffPair({
      documentId: 'deck',
      from: { kind: 'order', order: 2 },
      to: { kind: 'order', order: 3 },
      mode: 'raw',
      context,
    });
    expect(rawPair.afterText).toContain('/*@slides-id:');
  });

  it('maps missing versions and corrupted payloads to dedicated diff error codes', async () => {
    await expect(runtime.resolveAndReadDiffPair({
      documentId: 'deck',
      from: { kind: 'order', order: 99 },
      to: { kind: 'current' },
    })).rejects.toMatchObject<Partial<DocumentVersionDiffError>>({ code: 'version_not_found' });

    await expect(runtime.resolveAndReadDiffPair({
      documentId: 'deck',
      from: { kind: 'order', order: 3 },
      to: { kind: 'order', order: 2 },
    })).rejects.toMatchObject<Partial<DocumentVersionDiffError>>({ code: 'invalid_version_range' });
  });
});
