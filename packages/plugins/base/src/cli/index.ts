import type { BackendPluginCliContribution } from '@plugin/backend/pluginCli';
import { baseCliUsage } from './features/usage/baseCliUsage';

export const basePluginCli: BackendPluginCliContribution = {
  prepare: ({ argv }) => ({ status: 'completed', result: baseCliUsage(argv) }),
};
