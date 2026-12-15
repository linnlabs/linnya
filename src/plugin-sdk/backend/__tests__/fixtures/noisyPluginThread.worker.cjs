// 模拟插件线程里的依赖往 stdout 打印（例如排版库的 verbose 日志）。
const { parentPort } = require('node:worker_threads');

console.log('plugin-thread-console-log-noise');
process.stdout.write('plugin-thread-raw-stdout-noise\n');
parentPort.postMessage('done');
