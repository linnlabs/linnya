import type { BaseColumnTypeRegistry } from '../../../shared/definitions/columnTypes';
import { scalarColumns } from './functions/scalarColumns';
import { structuredColumns } from './functions/structuredColumns';

export const baseColumnTypes = {
  ...scalarColumns,
  ...structuredColumns,
} satisfies BaseColumnTypeRegistry;
