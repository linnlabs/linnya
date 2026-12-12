import { defineGenerationContract } from './generationContract';
import { createGenerationTestRuntime } from '../generation/testRuntime';

defineGenerationContract(createGenerationTestRuntime);
