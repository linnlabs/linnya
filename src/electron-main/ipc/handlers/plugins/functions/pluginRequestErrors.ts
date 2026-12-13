import { Logger } from '../../../../../shared/logger';
import { type PluginOperationFailure } from '@app/schemas';
import { PluginOperationError, toPluginOperationError } from '../../../../../features/plugins/install/definitions/pluginOperationError';

export const pluginRequestLogger = new Logger('PluginsIPC');

export function throwPluginOperationResultFailure(result: {
  readonly pluginId: string;
  readonly error: string;
  readonly errorCode?: PluginOperationFailure['code'];
  readonly diskSpace?: PluginOperationFailure['diskSpace'];
}): never {
  throw new PluginOperationError(result.errorCode ?? 'unknown', result.error, {
    pluginId: result.pluginId,
    ...(result.diskSpace ? { diskSpace: result.diskSpace } : {}),
  });
}

export function classifyPluginOperationError(error: unknown, pluginId?: string): PluginOperationFailure {
  const operationError = toPluginOperationError(error, { pluginId });
  const effectivePluginId = operationError.pluginId ?? pluginId;
  pluginRequestLogger.error('[plugins] operation failed', {
    pluginId: effectivePluginId,
    code: operationError.code,
    message: operationError.message,
    error,
  });
  return {
    code: operationError.code,
    ...(effectivePluginId ? { pluginId: effectivePluginId } : {}),
    ...(operationError.diskSpace ? { diskSpace: operationError.diskSpace } : {}),
  };
}

export function parsePluginId(value: unknown, label: string): string {
  const pluginId = typeof value === 'string' ? value.trim() : '';
  if (!pluginId) {
    throw new PluginOperationError('unknown', `[${label}] pluginId 不能为空`);
  }
  return pluginId;
}
