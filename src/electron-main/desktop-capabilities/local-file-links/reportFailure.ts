import { isRecord } from '@linnya/foundation';
import { Logger } from '../../../shared/logger';

const logger = new Logger('LocalFileLinks');
const operations = new Set(['pick', 'confirm', 'authorizations', 'query', 'open', 'reveal', 'transfer']);
const codePattern = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/u;

/** 系统错误常带本机路径，只记已知操作和形如错误码的标识。 */
export function reportLocalFileLinksFailure(phase: 'request' | 'ipc', raw: unknown, error: unknown) {
  const action = isRecord(raw) ? raw.action : undefined;
  const operation = isRecord(action) ? action.operation : undefined;
  const code = isRecord(error) ? error.code : undefined;
  const errorType = error instanceof Error ? error.constructor.name : typeof error;
  const codeOrType = typeof code === 'string' && codePattern.test(code) ? code : errorType;
  logger.error('本机文件链接请求失败', {
    phase,
    operation: typeof operation === 'string' && operations.has(operation) ? operation : 'unknown',
    errorCode: codePattern.test(codeOrType) ? codeOrType : 'unknown',
  });
}
