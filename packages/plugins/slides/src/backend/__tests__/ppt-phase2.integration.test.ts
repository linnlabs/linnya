import { executeSlidesCliCommand } from '../features/presentationCli/orchestration/executeSlidesCliCommand';
import { PresentationDraftRepository } from '../persistence';
import { PresentationRevisionScope } from '../features/presentationSourceHistory';
import Database from 'better-sqlite3';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PptCoordinator } from '@plugin/slides/backend-coordinator';
import { pptComposeProfile } from '@plugin/slides/backend-sandbox';
import { DeckAssembler } from '../engine/DeckAssembler.js';
import { FreeformCompiler } from '../engine/FreeformCompiler.js';
import { PptxReader } from '../engine/parser/PptxReader.js';
import { StructuredCompiler } from '../engine/StructuredCompiler.js';
import { PresentationRepository } from '../persistence';
import { PRESENTATION_DOCUMENT_SCHEMAS } from '../persistence/schemas/presentation.schema';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace.js';
import {
  getDefaultSandboxService,
  installDefaultSandboxRunner,
} from 'src/features/sandbox/sandboxCompositionRoot.js';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner.js';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema.js';
import { createInProcessPresentationBuildExecution } from '../features/presentationBuildExecution';

const WORKSPACE_NODES_DDL = `
  CREATE TABLE IF NOT EXISTS workspace_nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    parent_id TEXT,
    type TEXT NOT NULL,
    name TEXT NOT NULL,
    icon TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted_at INTEGER,
    last_opened_at INTEGER,
    access_count INTEGER DEFAULT 0,
    tags TEXT
  )
`;

const testSource = [
  'const slide = createSlide();',
  'slide.add(createText("Phase 2 Test"));',
  'slide.add(createText("Testing inspect flow"));',
  'compose({ title: "Phase 2 Test Deck", layout: "16x9", slides: [slide] });',
].join('\n');

function createStack(db: Database.Database) {
  const workspaceService = new WorkspaceService(db);
  const structuredCompiler = new StructuredCompiler();
  const freeformCompiler = new FreeformCompiler();
  const deckAssembler = new DeckAssembler(structuredCompiler, freeformCompiler);
  const repository = new PresentationRepository(db);
  const pptxReader = new PptxReader();
  const coordinator = new PptCoordinator(
    deckAssembler,
    pptxReader,
    repository,
    {
      async createPresentationNode(options) {
        return workspaceService.createNode({
          type: 'presentation',
          name: options.title,
          projectId: options.projectId,
          parentId: options.parentId ?? null,
        }).id;
      },
      async deletePresentationNode(nodeId) {
        workspaceService.deleteNode(nodeId);
      },
      async getPresentationProjectId(nodeId) {
        return workspaceService.getNode(nodeId)?.project_id ?? null;
      },
    },
    undefined,
    new PresentationDraftRepository(db),
    { revisionScope: new PresentationRevisionScope(), buildExecution: createInProcessPresentationBuildExecution() },
  );
  return { coordinator, deckAssembler, repository };
}

describe('Phase 2 integration', () => {
  let db: Database.Database;

  beforeAll(() => {
    installDefaultSandboxRunner(createSandboxEvaluatorTestRunner());
    getDefaultSandboxService().registerProfile(pptComposeProfile, { replace: true });
  });

  afterAll(() => {
    getDefaultSandboxService().unregisterProfile(pptComposeProfile.id);
  });

  beforeEach(() => {
    db = new Database(':memory:');
    db.exec(WORKSPACE_NODES_DDL);
    for (const ddl of [
      ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
      ...PRESENTATION_DOCUMENT_SCHEMAS,
    ]) {
      db.exec(ddl);
    }
  });

  afterEach(() => {
    db.close();
    vi.restoreAllMocks();
  });

  it('inspects a codegen presentation from the current materialized PPTX', async () => {
    const { coordinator, deckAssembler, repository } = createStack(db);
    const assembleSpy = vi.spyOn(deckAssembler, 'assemble');
    const created = await coordinator.getCodegenPresentationService().write(
      { source: testSource },
      { conversationId: 'conversation-1', projectId: 'project-1' },
    );

    const info = await coordinator.inspect(created.presentationId);

    expect(info.slideCount).toBe(1);
    const texts = info.slides[0]?.elements
      .filter((element) => element.type === 'text' && element.text)
      .map((element) => element.text);
    expect(texts).toContain('Phase 2 Test');
    expect(texts).toContain('Testing inspect flow');
    expect(assembleSpy).toHaveBeenCalledTimes(1);
    const document = await repository.getPresentation(created.presentationId);
    expect(document?.pptxArtifact.state === 'ready'
      && document.pptxArtifact.buffer.length > 0).toBe(true);
  });

  it('throws for a missing current presentation', async () => {
    const { coordinator } = createStack(db);

    await expect(coordinator.inspect('no-such-id')).rejects.toThrow('Presentation not found');
    await expect(executeSlidesCliCommand({
      kind: 'inspect', presentationId: 'no-such-id',
      request: { selection: { kind: 'all' }, includeHeuristics: false },
    }, coordinator)).resolves.toEqual({
      exitCode: 3, stdout: '', stderr: 'slides.cli.presentation_unavailable: Presentation could not be found.\n',
    });
  });
});
