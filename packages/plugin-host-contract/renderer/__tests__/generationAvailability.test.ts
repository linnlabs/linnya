import { createGenerationAvailabilityTestRuntime } from '../generation/testRuntime.ts';
import { defineGenerationAvailabilityContract } from './generationAvailabilityContract.ts';

defineGenerationAvailabilityContract('内存', createGenerationAvailabilityTestRuntime);
