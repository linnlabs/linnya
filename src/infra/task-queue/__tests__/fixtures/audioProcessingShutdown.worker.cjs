const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { getEnvironmentData, parentPort } = require('node:worker_threads');

parentPort.once('message', ({ outputDir, signal }) => {
  const gate = getEnvironmentData(outputDir);
  const dlopen = process.dlopen;
  process.dlopen = function (mod, filename, ...rest) {
    if (!filename.endsWith('opus.node')) return dlopen.call(this, mod, filename, ...rest);

    // 固定在首次同步加载的入口，直到宿主发起关闭。仍由真实的 Opus 完成初始化。
    parentPort.postMessage({ type: 'progress', stage: 'loading', percent: 0, bytesProcessed: 0, totalBytes: 0 });
    Atomics.wait(gate, 0, 0);
    const result = dlopen.call(this, mod, filename, ...rest);
    process.once('exit', () => {
      writeFileSync(join(outputDir, 'worker.log'), signal.aborted ? 'cancelled' : 'finished');
    });
    return result;
  };
});

require('tsx/cjs');
require('../../workers/audio-processing.worker.ts');
