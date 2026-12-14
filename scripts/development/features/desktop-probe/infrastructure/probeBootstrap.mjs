import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProbeError } from '../definitions/probeContract.mjs';

const bootstrap = fileURLToPath(new URL('../runtime/electronBootstrap.cjs', import.meta.url));

/** 直接启动 Desktop 的验收和探针看管器共用窗口、系统调用与主目录隔离。 */
export function prepareProbeBootstrap({ root, options, logs }, { keepAppIdentity = false } = {}) {
  const isolatedHome = join(root, 'home');
  if (options.explore) mkdirSync(isolatedHome, { recursive: true, mode: 0o700 });
  return {
    args: ['-r', bootstrap, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
      // 隐藏窗口也按所在屏幕的色彩配置合成。启动时固定 sRGB，避免换屏后截图发生有损的色彩往返转换。
      '--force-color-profile=srgb'],
    env: {
      ...(options.explore ? { HOME: isolatedHome } : {}),
      LINNYA_PROBE_WINDOW: options.window,
      LINNYA_PROBE_KEEP_APP_IDENTITY: keepAppIdentity ? '1' : '',
      LINNYA_PROBE_EFFECTS_JOURNAL: logs.effects ?? '',
      LINNYA_PROBE_EXPLORE: options.explore ? '1' : '',
      LINNYA_PROBE_MESSAGE_BOXES: options.messageBoxes ?? 'cancel',
      LINNYA_PROBE_WIDTH: String(options.width), LINNYA_PROBE_HEIGHT: String(options.height),
    },
  };
}

export function assertProbeWindow(log, mode) {
  if (!log.includes('[probe-bootstrap] ok') || !log.includes(`[probe-bootstrap] window intercepted mode=${mode} wantsShow=true`)) {
    throw new ProbeError('BOOTSTRAP_FAILED', 'Electron 窗口引导未生效');
  }
}
