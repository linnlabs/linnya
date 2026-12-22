import type { ISchemaProvider } from '../../../../shared/database/schema-provider';

import { ICON_LIBRARY_SCHEMAS } from './iconLibrary.schema';

export function getIconLibrarySchemaProviders(): ISchemaProvider[] {
  return [{ name: 'icon-library', getSchema: () => [...ICON_LIBRARY_SCHEMAS] }];
}
