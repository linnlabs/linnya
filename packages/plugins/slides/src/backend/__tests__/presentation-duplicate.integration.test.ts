import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { beforeAll, expect, it } from 'vitest';
import { createDocumentImageAssetRuntime } from '@plugin/backend/documentImageAsset';
import { createDocumentSvgAssetRuntime } from '@plugin/backend/documentSvgAsset';
import { registerDocumentTypeBackendHook, unregisterDocumentTypeBackendHook } from '@plugin/backend/documentTypeBackendHook';
import { createPptCoordinator, type PptCoordinator } from '@plugin/slides/backend-coordinator';
import { pptComposeProfile } from '@plugin/slides/backend-sandbox';
import { SLIDES_DOCUMENT_TYPE } from '@plugin/slides/shared/pluginMeta';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { createSqliteActionLedger, withActionActor } from 'src/domains/action-ledger';
import { ensureManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { createProjectLifecycle } from 'src/domains/projects';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { getDefaultSandboxService, installDefaultSandboxRunner } from 'src/features/sandbox/sandboxCompositionRoot';
import { createSandboxEvaluatorTestRunner } from 'src/features/sandbox/testing/createSandboxEvaluatorTestRunner';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { clearWorkspaceMutationPublisherForTesting, installWorkspaceMutationPublisher } from 'src/features/workspace/orchestration/workspaceMutationPublisherRegistry';
import { createSlidesDocumentHookRuntime } from '../documentHook/createSlidesDocumentHookRuntime';
import { createPresentationDocumentTypeBackendHook } from '../documentHook/presentationDocumentTypeBackendHook';
import { createInProcessPresentationBuildExecution } from '../features/presentationBuildExecution';
import { PresentationHistoryRepository } from '../features/presentationSourceHistory';
import { PresentationDraftRepository, PresentationRepository } from '../persistence';
import {
  disposeTestPptCoordinator,
  installPresentationSchemas,
  watchHistoryMaintenanceFailures,
} from './helpers/ppt-coordinator-harness';

beforeAll(watchHistoryMaintenanceFailures);

it('copies the last compiled Slides version and its assets through the sidebar lifecycle', async () => {
  const appDataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-slides-copy-'));
  const databaseService = new DatabaseService(':memory:');
  let coordinator: PptCoordinator | undefined;
  installWorkspaceMutationPublisher(() => undefined);
  installDefaultSandboxRunner(createSandboxEvaluatorTestRunner());
  getDefaultSandboxService().registerProfile(pptComposeProfile, { replace: true });
  registerDocumentTypeBackendHook(createPresentationDocumentTypeBackendHook(createSlidesDocumentHookRuntime));

  try {
    databaseService.initialize();
    const db = databaseService.getDb();
    installPresentationSchemas(db);
    ensureManagedImageStoreBinding({ db });
    const projectId = createProjectLifecycle(db).create({ name: 'Design' });
    const workspace = new WorkspaceService(db);
    const parentId = workspace.createFolder(projectId, 'Assets');
    const imageBytes = await sharp({
      create: { width: 16, height: 9, channels: 3, background: '#176b92' },
    }).png().toBuffer();
    const imagePath = path.join(appDataRoot, 'reference.png');
    await fs.writeFile(imagePath, imageBytes);

    const imageAssets = createDocumentImageAssetRuntime(db, { appDataRoot });
    const svgAssets = createDocumentSvgAssetRuntime(db, { appDataRoot });
    coordinator = createPptCoordinator(db, {
      buildExecution: createInProcessPresentationBuildExecution(),
      documentImageAssetRuntime: imageAssets,
      documentSvgAssetRuntime: svgAssets,
      conversationFilePathResolver: { resolveRelativePath: async () => imagePath },
      svgGraphicFallbackRasterizer: {
        async rasterizeSvgGraphic() {
          return { pngBytes: imageBytes, widthPx: 16, heightPx: 9 };
        },
      },
    });

    const codegen = coordinator.getCodegenPresentationService();
    const context = { projectId, parentId, conversationId: 'conversation-1' };
    const first = await codegen.write({
      source: 'compose({ title: "Asset deck", slides: [createSlide()] });',
    }, context);
    const svg = '<svg viewBox="0 0 100 50"><path d="M0 25L100 25" stroke="#2563EB"/></svg>';
    const saved = await codegen.write({
      presentation_id: first.presentationId,
      source: [
        'const slide = createSlide();',
        'slide.add(createImage({ src: "generated-images/reference.png", width: 4, height: 2 }));',
        `slide.add(createSvgGraphic({ source: ${JSON.stringify(svg)}, width: 2, height: 1, altText: "Blue line" }));`,
        'compose({ title: "Asset deck", slides: [slide] });',
      ].join('\n'),
    }, context);
    expect(saved.buildStatus, JSON.stringify(saved.buildFailure)).toBe('ready');
    expect(saved.versionNumber).toBe(2);
    const sourceId = saved.presentationId;
    const sourceNode = workspace.getNode(sourceId);
    assert(sourceNode);
    const copyName = workspace.createAvailableSiblingCopyName({ projectId, parentId, sourceName: sourceNode.name });
    await fs.unlink(imagePath);
    const savedRender = await coordinator.getRenderModel(sourceId);
    expect((await codegen.write({ presentation_id: sourceId, source: 'const broken: number =' }, context)).buildStatus)
      .toBe('draft');

    const documents = new PresentationRepository(db);
    const drafts = new PresentationDraftRepository(db);
    const original = await documents.getPresentation(sourceId);
    const originalDraft = drafts.get(sourceId);
    const originalHistory = await documents.listRevisions(sourceId);
    assert(original?.pptxArtifact.state === 'ready' && originalDraft);

    const { nodeId } = await withActionActor({ kind: 'user' }, () => duplicateWorkspaceDocument({
      workspace,
      resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({ db, databaseService, workspaceService: workspace }),
      nodeId: sourceId,
    }));
    expect(workspace.getNode(nodeId)).toMatchObject({ project_id: projectId, parent_id: parentId, name: copyName });
    const copied = await documents.getPresentation(nodeId);
    assert(copied?.pptxArtifact.state === 'ready');
    expect(copied).toMatchObject({
      nodeId,
      currentRevision: 1,
      title: copyName,
      deckSource: original.deckSource,
      deckSpec: original.deckSpec,
      pptxArtifact: { buffer: original.pptxArtifact.buffer, revisionId: copied.currentRevisionId },
    });
    expect(copied.currentRevisionId).not.toBe(original.currentRevisionId);
    expect(await documents.listRevisions(nodeId)).toMatchObject([
      { revision: 1, parentRevisionId: null, storageKind: 'checkpoint', origin: 'create' },
    ]);
    expect(drafts.get(nodeId)).toBeNull();
    expect(await documents.getPresentation(sourceId)).toEqual(original);
    expect(await documents.listRevisions(sourceId)).toEqual(originalHistory);
    expect(drafts.get(sourceId)).toEqual(originalDraft);
    expect(createSqliteActionLedger(db).listDocumentChanges({ projectId, limit: 10 }).changes).toMatchObject([
      { documentId: nodeId, actorKind: 'user', actions: ['create'] },
    ]);

    const assets = new PresentationHistoryRepository(db).listRevisionAssets(copied.currentRevisionId);
    const image = assets.find(asset => asset.kind === 'image');
    const graphic = assets.find(asset => asset.kind === 'svg');
    assert(image && graphic);
    expect((await imageAssets.readOwnedImage({ documentId: nodeId, assetId: image.assetId })).dataUri)
      .toBe((await imageAssets.readOwnedImage({ documentId: sourceId, assetId: image.assetId })).dataUri);
    expect((await svgAssets.readOwnedSvg({ documentId: nodeId, assetId: graphic.assetId })).canonicalSvg)
      .toBe((await svgAssets.readOwnedSvg({ documentId: sourceId, assetId: graphic.assetId })).canonicalSvg);
    expect((await coordinator.getRenderModel(nodeId)).slides).toEqual(savedRender.slides);
  } finally {
    await disposeTestPptCoordinator(coordinator);
    unregisterDocumentTypeBackendHook(SLIDES_DOCUMENT_TYPE);
    getDefaultSandboxService().unregisterProfile(pptComposeProfile.id);
    clearWorkspaceMutationPublisherForTesting();
    databaseService.close();
    await fs.rm(appDataRoot, { recursive: true, force: true });
  }
});
