import { defineHistoryTimeContract } from './historyTimeContract.ts';
import { createHistoryTimeTestRuntime } from '../history-time/testRuntime.ts';

defineHistoryTimeContract('内存', createHistoryTimeTestRuntime);
