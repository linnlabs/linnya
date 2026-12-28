import type { ISchemaProvider } from '../../../../shared/database/schema-provider';

import { CUSTOM_AGENT_SCHEMAS } from './customAgents.schema';

export function getCustomAgentsSchemaProviders(): ISchemaProvider[] {
  return [{ name: 'custom-agents', getSchema: () => [...CUSTOM_AGENT_SCHEMAS] }];
}
