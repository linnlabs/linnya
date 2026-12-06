import type { PluginMigrationDefinition } from '@plugin/backend/pluginMigration';
import { initialKnowledgeSchema } from './migrations/initialKnowledgeSchema';

import { defaultGraphIndexingOff } from './migrations/defaultGraphIndexingOff';
import { addKnowledgeGraphSourceDocIndex } from './migrations/addKnowledgeGraphSourceDocIndex';

export const knowledgePluginMigrations: readonly PluginMigrationDefinition[] = [
  initialKnowledgeSchema,
  defaultGraphIndexingOff,
  addKnowledgeGraphSourceDocIndex,
];
