import type Database from 'better-sqlite3';
import { ModelCallPurposeSchema } from '@app/schemas/plugins/inference-worker';
import { classifyAiSdkFailure } from '@linnlabs/linnkit-provider-ai-sdk';
import { modelCatalog as defaultCatalog, type ModelConfig } from 'src/domains/model-catalog';
import {
  TranscriptionFailure,
  TranscriptionModelUnavailableError,
  type TranscriptionPort,
} from 'src/features/transcription';
import { TRANSCRIPTION_MODEL_POLICY } from '../../../agent-registry/internals/transcription';
import { resolveModelIdFromPolicy } from '../../../agent-registry/modelPolicyResolver';
import {
  createModelCallSettlement,
  createOneShotUsageRecorder,
  runMeteredModelCall,
} from '../../token-accounting';
import type { transcribeWithAiSdk } from '../capabilities/ai-sdk/orchestration/transcribeWithAiSdk';

/** 转写只需要的目录能力。测试尚未保存的模型时由调用方传入临时目录。 */
export interface TranscriptionModelCatalog {
  initialize(): Promise<void>;
  getModel(id: string): ModelConfig | undefined;
  getModelsByCapability(capability: string): readonly Pick<ModelConfig, 'id'>[];
  resolveCredential(modelId: string): string | undefined;
}

const settlement = createModelCallSettlement('Transcription', '语音转写');

/** 启动时不加载 `ai`，第一次转写才加载。 */
const invoke: typeof transcribeWithAiSdk = async (route, request) => {
  const capability = await import('../capabilities/ai-sdk/orchestration/transcribeWithAiSdk');
  return capability.transcribeWithAiSdk(route, request);
};

/** 交给短音频和长音频服务的转写端口，用量写入传入的工作区数据库。 */
export function createMeteredTranscriptionPort(
  db: Database.Database,
  dependencies: { readonly catalog?: TranscriptionModelCatalog } = {}
): TranscriptionPort {
  const catalog = dependencies.catalog ?? defaultCatalog;
  const record = createOneShotUsageRecorder(db);
  return {
    async transcribe({ modelId: requestedModelId, audio, signal, ...call }) {
      const purpose = ModelCallPurposeSchema.parse(call.purpose);
      await catalog.initialize();
      const modelId =
        requestedModelId ||
        resolveModelIdFromPolicy(TRANSCRIPTION_MODEL_POLICY, {
          resolveByCapability: capability => catalog.getModelsByCapability(capability)[0]?.id,
        });
      if (!modelId) throw new TranscriptionModelUnavailableError();
      const route = catalog.getModel(modelId)?.transcription_route;
      if (!route) {
        throw new TranscriptionFailure(
          'protocol',
          'route_missing',
          false,
          `模型 '${modelId}' 不存在或不支持语音转写`
        );
      }
      const apiKey = catalog.resolveCredential(modelId);
      if (!apiKey) {
        throw new TranscriptionFailure(
          'protocol',
          'credential_missing',
          false,
          `语音转写模型 '${modelId}' 缺少凭据`
        );
      }
      // 已经取消的请求不发出，也不记用量。
      signal?.throwIfAborted();

      const output = await runMeteredModelCall(settlement, record, {
        purpose,
        modelId,
        request: () => invoke({ route, apiKey }, { audio, signal }),
        classifyError(cause) {
          const { kind, code, retryable } = classifyAiSdkFailure(cause, signal);
          return {
            failure: { kind, code, cancelled: kind === 'aborted', requestSent: true },
            error: new TranscriptionFailure(kind, code, retryable, `语音转写请求失败：${code}`),
          };
        },
        reject: (code, message) => new TranscriptionFailure('protocol', code, false, message),
      });
      return { ...output, modelId };
    },
  };
}
