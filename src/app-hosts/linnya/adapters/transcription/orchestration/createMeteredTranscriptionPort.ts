import type Database from 'better-sqlite3';
import { modelCatalog } from 'src/domains/model-catalog';
import {
  TranscriptionEngine,
  TranscriptionProviderError,
  type TranscriptionModelCatalog,
  type TranscriptionPort,
} from 'src/features/transcription';
import { describeUnexpectedError } from 'src/shared/logging';
import { TRANSCRIPTION_MODEL_POLICY } from '../../../agent-registry/internals/transcription';
import { resolveModelIdFromPolicy } from '../../../agent-registry/modelPolicyResolver';
import {
  createModelCallSettlement,
  createOneShotUsageRecorder,
  runMeteredModelCall,
  type ModelCallFailure,
} from '../../token-accounting';

const settlement = createModelCallSettlement('Transcription', '语音转写');

function classifyFailure(error: unknown, signal: AbortSignal | undefined): ModelCallFailure {
  if (signal?.aborted) return { kind: 'aborted', code: 'request_aborted', cancelled: true, requestSent: true };
  const sent = { cancelled: false, requestSent: true };
  if (error instanceof TranscriptionProviderError) {
    return { ...sent, kind: 'provider', code: `provider_http_${error.providerStatus}` };
  }
  if (error instanceof TypeError) return { ...sent, kind: 'transport', code: 'provider_transport_error' };
  return { ...sent, kind: 'protocol', code: 'provider_protocol_error', unexpected: describeUnexpectedError(error) };
}

/** 交给短音频和长音频服务的转写端口，用量写入传入的工作区数据库。 */
export function createMeteredTranscriptionPort(
  db: Database.Database,
  dependencies: { readonly catalog?: TranscriptionModelCatalog } = {}
): TranscriptionPort {
  const record = createOneShotUsageRecorder(db);
  return new TranscriptionEngine({
    ...dependencies,
    meter: ({ signal, ...call }, request) => runMeteredModelCall(settlement, record, {
      ...call,
      request,
      classifyError: error => ({ failure: classifyFailure(error, signal), error }),
      // 转写没有调用方重试，普通错误就会结束整次转写。
      reject: (_code, message) => new Error(message),
    }),
    resolveDefaultModelId: () => resolveModelIdFromPolicy(TRANSCRIPTION_MODEL_POLICY, {
      resolveByCapability: capability => modelCatalog.getModelsByCapability(capability)[0]?.id,
    }),
  });
}
