import type { BaseColumnTypeRegistry } from '../../../shared/definitions/columnTypes';
import { scalarColumns } from './functions/scalarColumns';
import { structuredColumns } from './functions/structuredColumns';
import { displayColumns } from './functions/displayColumns';
import { systemColumns } from './functions/systemColumns';

export const baseColumnTypes = {
  ...scalarColumns,
  ...structuredColumns,
  ...displayColumns,
  ...systemColumns,
} satisfies BaseColumnTypeRegistry;
