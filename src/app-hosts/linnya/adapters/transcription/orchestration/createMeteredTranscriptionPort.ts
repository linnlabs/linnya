import type Database from 'better-sqlite3';
import {
  TranscriptionEngine,
  TranscriptionProviderError,
  type TranscriptionPort,
} from 'src/features/transcription';
import {
  createModelCallSettlement,
  createOneShotUsageRecorder,
  describeUnexpectedError,
  runMeteredModelCall,
  type ModelCallFailure,
} from '../../token-accounting';

const settlement = createModelCallSettlement('Transcription', '语音转写');

/** 转写端口没有取消信号，因此只有成功和失败。 */
function classifyFailure(error: unknown): ModelCallFailure {
  const sent = { cancelled: false, requestSent: true };
  if (error instanceof TranscriptionProviderError) {
    return { ...sent, kind: 'provider', code: `provider_http_${error.providerStatus}` };
  }
  if (error instanceof TypeError) return { ...sent, kind: 'transport', code: 'provider_transport_error' };
  return { ...sent, kind: 'protocol', code: 'provider_protocol_error', unexpected: describeUnexpectedError(error) };
}

/** 交给短音频和长音频服务的转写端口，用量写入传入的工作区数据库。 */
export function createMeteredTranscriptionPort(db: Database.Database): TranscriptionPort {
  const record = createOneShotUsageRecorder(db);
  return new TranscriptionEngine((call, request) => runMeteredModelCall(settlement, record, {
    ...call,
    request,
    classifyError: error => ({ failure: classifyFailure(error), error }),
    // 转写没有调用方重试，普通错误就会结束整次转写。
    reject: (_code, message) => new Error(message),
  }));
}
