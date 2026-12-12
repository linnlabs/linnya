import { createServer } from 'vite';

export async function startRendererDevelopmentServer({ root, port = 5173, cacheDir, watch, recording = false, log = console.info } = {}) {
  // 直接绑定后读取实际端口，避免探测端口与真正监听之间被其他开发实例占用。
  // Vite 的 mergeConfig 会忽略 null 覆盖：当项目 vite.config.mjs 已声明 server.watch 对象时，
  // 仅传 inlineConfig.server.watch = null 无法真正关闭 chokidar，需要通过插件在配置解析阶段显式置空。
  const disableWatchPlugin = watch === null
    ? [{
        name: 'linnya:disable-dev-server-watch',
        enforce: 'post',
        config(userConfig) {
          userConfig.server = { ...userConfig.server, watch: null };
        },
        configResolved(resolvedConfig) {
          resolvedConfig.server.watch = null;
        },
      }]
    : [];
  const viteServer = await createServer({
    root,
    cacheDir,
    server: {
      host: '127.0.0.1',
      // 只为带录制通道的源码桌面允许同源采样，实际采样仍由用户开停。
      ...(recording ? { headers: { 'Document-Policy': 'js-profiling' } } : {}),
      port,
      ...(watch !== undefined ? { watch } : {}),
    },
    ...(disableWatchPlugin.length > 0 ? { plugins: disableWatchPlugin } : {}),
  });
  try {
    await viteServer.listen();
    const address = viteServer.httpServer?.address();
    if (!address || typeof address === 'string') {
      throw new Error('Vite 已启动，但无法读取监听端口');
    }
    const url = `http://127.0.0.1:${address.port}`;
    log(`[renderer] dev server: ${url}`);
    return { viteServer, url };
  } catch (error) {
    await viteServer.close();
    throw error;
  }
}
