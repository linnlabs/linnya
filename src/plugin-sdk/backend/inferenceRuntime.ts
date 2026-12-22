import type { PluginInferencePort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { createPluginInferencePort } from 'src/app-hosts/linnya/adapters/inference';
import { getDatabaseService } from 'src/electron-main/services/database';

export type * from '@linnya/plugin-host-contract/backend/inferenceRuntime';

/** 只返回执行能力；不透传目录、路由、凭据存储或 Provider SDK。 */
export function getPluginInferencePort(): PluginInferencePort {
  return createPluginInferencePort(getDatabaseService().getDb());
}
