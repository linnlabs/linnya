import { IMAGE_GENERATION_TOOL_ERROR_CODES } from '@app/schemas';
import type Database from 'better-sqlite3';
import type { GenerationExecution } from '@linnya/plugin-host-contract/backend/generation/runtime';
import type { TextGenerationPort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { ImageGenerationFailure, type ImageGenerationPort } from 'src/domains/image-generation';
import { TextGenerationFailure } from 'src/domains/model-inference';
import { createProjectLifecycle } from 'src/domains/projects';
import { createSqliteLocalImageAssetLedger } from 'src/domains/assets/features/local-image-registration';
import { createManagedImageIngress } from 'src/domains/assets/features/managed-image-ingress';
import { readManagedImageStoreBinding } from 'src/domains/assets/features/managed-image-store-binding';
import { createManagedImageStoragePaths } from 'src/domains/assets/shared/managed-image-storage';
import { registerGeneratedProjectAssets } from 'src/domains/assets/features/generated-image-publication';
import { isProjectAssetAvailable } from 'src/domains/assets/features/document-asset-facts';
import { createWorkspaceVerifiedImageLoader } from 'src/features/workspace/assets/shared/verified-image';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { INFERENCE_ADMISSION_ERROR_CODES } from '../../../adapters/inference';
import { generateAndPublishImages } from '../../image-generation';
import { LINNYA_FLOW_IMAGE_INGRESS_POLICY as policy } from '../../../adapters/flow/incoming-events/definitions/flowImageIngressPolicy';

/** 用户确认后按项生成的文字，提示词由插件逐项提供，没有固定的提示词定义可以挂靠。 */
const PLUGIN_GENERATION_PURPOSE = 'plugin_generation';
/** 同一流程里的图片请求，与文字和对话工具生成的图片分开统计。 */
const PLUGIN_IMAGE_GENERATION_PURPOSE = 'plugin_image_generation';

export function createPluginGenerationExecution(host: {
  db: () => Database.Database; appDataRoot: () => string; text: () => TextGenerationPort;
  image: () => ImageGenerationPort; supportsReferences: (modelId: string) => Promise<boolean>;
}): GenerationExecution {
  return async (projectId, work, modelId, signal) => {
    try {
      signal.throwIfAborted();
      const db = host.db();
      createProjectLifecycle(db).get(projectId);
      if (work.kind === 'text') {
        const user = { role: 'user' as const, content: [{ type: 'text' as const, text: work.item.prompt }] };
        const reply = await host.text().generate({ purpose: PLUGIN_GENERATION_PURPOSE, modelId, signal,
          messages: work.instructions === undefined ? [user] : [
            { role: 'system' as const, content: work.instructions },
            user,
          ] });
        if (reply.finishReason === 'content_filter') return { failure: 'provider_rejected' };
        if (!reply.text.trim()) return { failure: 'invalid_response' };
        return { output: { kind: 'text', text: reply.text, modelId } };
      }
      const { item } = work;
      const appDataRoot = host.appDataRoot();
      const { storeId } = readManagedImageStoreBinding(db);
      const { contentRoot } = createManagedImageStoragePaths(appDataRoot, storeId);
      const refs = item.referenceAssetIds ?? [];
      if (refs.length && !(await host.supportsReferences(modelId))) return { failure: 'provider_rejected' };
      const workspace = new WorkspaceService(db);
      if (refs.some(id => !isProjectAssetAvailable(db, projectId, id, doc => workspace.getNode(doc)?.project_id === projectId))) {
        return { failure: 'invalid_response' };
      }
      const loader = createWorkspaceVerifiedImageLoader({ db, storage: { appDataRoot, contentRoot }, maxImagePixels: policy.maxImagePixels });
      const images = await loader.loadImages(refs.map(assetId => ({ assetId })));
      const ingress = createManagedImageIngress({ ...policy, appDataRoot, storeId, ledger: createSqliteLocalImageAssetLedger({ db }) });
      const assetIds = await generateAndPublishImages({ purpose: PLUGIN_IMAGE_GENERATION_PURPOSE, modelId, signal, prompt: item.prompt, count: item.count, shape: item.shape,
        referenceImages: images.map(image => image.bytes), async publish(outputs) {
          if (outputs.length !== item.count) throw new Error('invalid_image_count');
          const ids: string[] = [];
          for (const bytes of outputs) {
            signal.throwIfAborted();
            ids.push((await ingress.ingestImageBytes({ bytes })).assetId);
          }
          signal.throwIfAborted();
          registerGeneratedProjectAssets(db, projectId, ids);
          return ids;
        } }, { imageGeneration: host.image() });
      return { output: { kind: 'image', assetIds, modelId } };
    } catch (error) {
      if (signal.aborted) return { failure: 'cancelled' };
      // 尺寸形式在供应商请求前校验，插件需要这个原因才能引导用户修改输入。
      if (error instanceof ImageGenerationFailure && error.code === 'image_shape_mismatch') {
        return { failure: error.code };
      }
      // 用户确认后模型配置仍可能被移除，沿用用途未配置时的业务结果。
      if (error instanceof ImageGenerationFailure && (error.code === 'model_not_found' || error.code === 'route_missing')) {
        return { failure: IMAGE_GENERATION_TOOL_ERROR_CODES.modelNotConfigured };
      }
      if (error instanceof TextGenerationFailure &&
        (error.code === INFERENCE_ADMISSION_ERROR_CODES.MODEL_NOT_FOUND || error.code === INFERENCE_ADMISSION_ERROR_CODES.ROUTE_MISSING)) {
        return { failure: 'text_generation.model_not_configured' };
      }
      if (error instanceof TextGenerationFailure || error instanceof ImageGenerationFailure) {
        switch (error.kind) {
          case 'aborted': return { failure: 'cancelled' };
          case 'transport': return { failure: 'network' };
          case 'provider': return { failure: 'provider_rejected' };
        }
      }
      return { failure: 'invalid_response' };
    }
  };
}
