import { startRendererDevelopmentServer } from '../../../orchestration/startRendererDevelopmentServer.mjs';

// Vite 自己处理 SIGTERM 并退出进程，因此它不能与 Desktop 看管器共用进程。
// CI 的临时检出刚写入大量文件，macOS fsevents 延迟合并的元数据事件会被 Chokidar 当成文件改动，触发整页重载或重启 Vite；
// CI 步骤不热改源码，关闭文件监听。本机交互调试仍保留热更新。
const starting = startRendererDevelopmentServer({
  root: process.argv[2],
  port: Number(process.argv[4]),
  cacheDir: process.argv[3],
  ...(process.env.CI ? { watch: null } : {}),
});
process.on('disconnect', async () => {
  try {
    const { viteServer } = await starting;
    await viteServer.close();
  } finally {
    process.exit();
  }
});
const { url } = await starting;
if (process.connected) process.send({ url });
