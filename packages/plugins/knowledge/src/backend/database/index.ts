import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { initialKnowledgeSchema } from './migrations/initialKnowledgeSchema';

import { defaultGraphIndexingOff } from './migrations/defaultGraphIndexingOff';

export const knowledgePluginMigrations: readonly PluginMigrationDefinition[] = [initialKnowledgeSchema, defaultGraphIndexingOff];
