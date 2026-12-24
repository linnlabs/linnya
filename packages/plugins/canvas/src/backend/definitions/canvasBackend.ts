import { canvasManifest, canvasPluginMeta } from '../../shared/definitions/pluginMeta';
import {
  CANVAS_CHANGED_CHANNEL,
  CANVAS_GROUPS_CHANGED_CHANNEL,
  CANVAS_HISTORY_BUDGET_CHANNEL,
  CANVAS_RESTORED_CHANNEL,
} from '../../shared/definitions/canvasPushChannels';
import { canvasPluginMigrations } from '../persistence/migrations';

export const CANVAS_RUNTIME_EFFECT_ID = 'canvas-document-runtime';

/** 迁移在禁用时也可能执行，保留轻量的真实实现，与完整入口共用一份定义。 */
export const canvasBackendMetadata = {
  meta: canvasPluginMeta,
  ownedTables: canvasManifest.ownedTables,
  pluginMigrations: canvasPluginMigrations,
  rendererPush: {
    channels: [
      CANVAS_CHANGED_CHANNEL,
      CANVAS_GROUPS_CHANGED_CHANNEL,
      CANVAS_HISTORY_BUDGET_CHANNEL,
      CANVAS_RESTORED_CHANNEL,
    ],
  },
};
