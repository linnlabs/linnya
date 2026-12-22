import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { createPluginWorkerInferencePort } from 'src/plugin-sdk/backend/worker/inferenceRuntime';
import { parseImageWithAi } from '../imageParser';

const input: unknown = workerData;
if (
  typeof input !== 'object' ||
  input === null ||
  !('inputPath' in input) ||
  typeof input.inputPath !== 'string'
) {
  throw new Error('fixture missing inputPath');
}

const inference = createPluginWorkerInferencePort();
try {
  const bytes = await readFile(input.inputPath);
  const blocks = await parseImageWithAi(
    new Uint8Array(bytes),
    'worker-image-doc',
    inference.textGeneration,
    'vision-model'
  );
  parentPort?.postMessage({ type: 'completed', result: { blocks } });
} catch (error) {
  parentPort?.postMessage({
    type: 'failed',
    error: error instanceof Error ? error.message : String(error),
  });
} finally {
  inference.dispose();
}
