import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

import { measurementWorkerHtml } from './definitions/desktopDistOutputs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');

export async function copyMeasurementWorkerAssets() {
  const sourcePath = path.join(rootDir, measurementWorkerHtml.source);
  const destinationPath = path.join(rootDir, measurementWorkerHtml.output);
  await fs.ensureDir(path.dirname(destinationPath));
  await fs.copy(sourcePath, destinationPath);
  console.log(`[copy-measurement-worker-assets] Copied ${sourcePath} -> ${destinationPath}`);
}

const isDirectExecution = process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  copyMeasurementWorkerAssets().catch((error) => {
    console.error('[copy-measurement-worker-assets] Failed:', error);
    process.exit(1);
  });
}
