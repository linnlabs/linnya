import type { GenerationReadinessFacts } from '@app/schemas';
import { generationAvailability } from './availability.ts';

export function createGenerationAvailabilityTestRuntime() {
  let configured: GenerationReadinessFacts | null = null;
  return {
    configure(value: typeof configured) { configured = value; },
    read: async () => generationAvailability(configured),
  };
}
