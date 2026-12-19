const { channel } = require('node:diagnostics_channel');
const path = require('node:path');
const { createInterface } = require('node:readline');

exports.LINNYA_CLI_RUNTIME_HOST_CONTRACT_VERSION = 1;

/** @param {import('../../../../../src/app-hosts/linnya/cli-runtime').CliRuntimeHostInput} input */
exports.runCliRuntimeHost = async input => {
  const runtime = require(path.join(input.developmentRoot, 'dist/main/linnya-cli-runtime.cjs'));
  const launches = channel('child_process');
  const children = [];
  const observe = ({ process }) => children.push(process);
  launches.subscribe(observe);
  try {
    await runtime.runCliRuntimeHost({
      ...input,
      onReady(identity) {
        const child = children.find(candidate => candidate.pid === identity.pid);
        if (!child) throw new Error('未观察到 CLI 启动的 App Server');
        // ready 已消费。暂缓交付下一个控制帧，避免 ACK 先到时 supervisor 提前释放 RPC。
        const responses = child.stdio[5];
        const control = createInterface({ input: child.stdout });
        control.pause();
        control.on('line', line => {
          const frame = JSON.parse(line);
          if (frame.kind === 'response' && frame.operation === 'shutdown'
            && responses.writableCorked && responses.writableLength > 0) {
            input.stderrSink.write('fixture-delayed-shutdown-diagnostic\n');
          }
        });
        // 按完整 RPC 行观察真实请求，不依赖 stderr 分片或日志输出队列。handler 在微任务中执行。
        const requests = createInterface({ input: child.stdio[4] });
        requests.on('line', line => {
          if (!line.includes('App Server Backend 已关停')) return;
          responses.cork();
          // 先让真实 handler 写入响应队列，再交付 ACK。supervisor 收到 ACK 后的 end() 会冲出积压字节。
          setImmediate(() => control.resume());
        });
        input.onReady(identity);
      },
    });
  } finally {
    launches.unsubscribe(observe);
  }
};
