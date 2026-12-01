import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const repoRoot = realpathSync(fileURLToPath(new URL('../../../../../', import.meta.url)));
export const defaultOptions = Object.freeze({ name: 'default', mode: 'dev', window: 'hidden', width: 1400, height: 900 });
export const idleMs = 30 * 60_000;

/**
 * 看管进程启动 Desktop 的各阶段上限。哪一步超时由看管进程报出具体阶段；`up` 等待的总时长由它们相加，
 * 不能比看管进程自己的预算短，否则慢机器上客户端先放弃，只剩一句笼统的“启动超时”。
 */
export const probeStartupStageMs = Object.freeze({
  vite: 15_000, electronIdentity: 2_000, cdpPort: 15_000, renderer: 25_000,
  // 每个实例有自己的 Vite 缓存，新实例首屏要现场转换模块。3 核的 GitHub macOS 机器上实测：主窗口建好后
  // 24 秒首屏才就绪，Renderer 插件再加载 9 秒以上仍未结束；本机热缓存只要 3 秒。上限只决定卡死多久才报错。
  desktopReady: 60_000,
});
// 余量留给阶段之间的进程派生、会话文件读写和轮询间隔。
export const probeStartupMs = Object.values(probeStartupStageMs).reduce((total, stage) => total + stage, 0) + 10_000;

const exitCodes = {
  USAGE: 2, NOT_RUNNING: 3, TIMEOUT: 4,
  STALE_REF: 5, NOT_FOUND: 5, NOT_VISIBLE: 5, HIT_TEST_BLOCKED: 5, AMBIGUOUS_TARGET: 5,
  FOLLOW_MISMATCH: 6,
};

export class ProbeError extends Error {
  constructor(code, message, hint, details) {
    super(message);
    this.code = code;
    this.hint = hint;
    this.details = details;
    this.exitCode = exitCodes[code] ?? 1;
  }
}
