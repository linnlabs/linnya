import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWindowRendererRecovery } from './createWindowRendererRecovery';

function createWindow() {
  const ports = {
    reload: vi.fn(),
    notifyRecovered: vi.fn(),
    terminateHungRenderer: vi.fn(),
    requestQuit: vi.fn(),
    askAfterCrash: vi.fn<(signal: AbortSignal) => Promise<'reload' | 'quit'>>().mockResolvedValue('reload'),
    askWhenHung: vi.fn<(signal: AbortSignal) => Promise<'wait' | 'reload'>>().mockResolvedValue('reload'),
  };
  return { recovery: createWindowRendererRecovery(ports), ports };
}

describe('主窗口恢复', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('首次异常退出重载原窗口，等新页面首帧才通知一次', () => {
    const { recovery, ports } = createWindow();
    recovery.firstPaintReady();
    recovery.rendererGone('oom', false);
    expect(ports.reload).toHaveBeenCalledOnce();
    expect(ports.notifyRecovered).not.toHaveBeenCalled();
    recovery.firstPaintReady();
    recovery.firstPaintReady();
    expect(ports.notifyRecovered).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(60_000);
    recovery.rendererGone('crashed', false);
    expect(ports.reload).toHaveBeenCalledTimes(2);
    expect(ports.askAfterCrash).not.toHaveBeenCalled();
  });

  it.each(['reload', 'quit'] as const)('一分钟内连续崩溃时停止自动重载，执行用户选择 %s', async choice => {
    const { recovery, ports } = createWindow();
    ports.askAfterCrash.mockResolvedValueOnce(choice);
    recovery.rendererGone('killed', false);
    recovery.firstPaintReady();
    vi.advanceTimersByTime(59_999);
    recovery.rendererGone('crashed', false);
    expect(ports.reload).toHaveBeenCalledOnce();
    expect(ports.askAfterCrash).toHaveBeenCalledOnce();
    expect(ports.requestQuit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(ports.reload).toHaveBeenCalledTimes(choice === 'reload' ? 2 : 1);
    expect(ports.requestQuit).toHaveBeenCalledTimes(choice === 'quit' ? 1 : 0);
    if (choice === 'reload') {
      recovery.rendererGone('crashed', false);
      expect(ports.askAfterCrash).toHaveBeenCalledTimes(2);
      expect(ports.reload).toHaveBeenCalledTimes(2);
      recovery.dispose();
    }
  });

  it('正常退出、退出准备和窗口销毁不自动重载，退出取消后可再次选择', async () => {
    const { recovery, ports } = createWindow();
    recovery.rendererGone('clean-exit', false);
    recovery.rendererGone('crashed', true);
    expect(ports.askAfterCrash).not.toHaveBeenCalled();
    recovery.offerReload();
    const [signal] = ports.askAfterCrash.mock.calls[0];
    recovery.dispose();
    expect(signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    recovery.rendererGone('killed', false);
    expect(ports.reload).not.toHaveBeenCalled();
  });

  it('短暂卡顿不打断操作，弹框后自行恢复会撤回并忽略迟到的重载选择', async () => {
    const { recovery, ports } = createWindow();
    recovery.unresponsive();
    vi.advanceTimersByTime(9_999);
    recovery.responsive();
    vi.advanceTimersByTime(1);
    expect(ports.askWhenHung).not.toHaveBeenCalled();

    recovery.unresponsive();
    vi.advanceTimersByTime(10_000);
    recovery.unresponsive();
    expect(ports.askWhenHung).toHaveBeenCalledOnce();
    const [signal] = ports.askWhenHung.mock.calls[0];
    recovery.responsive();
    expect(signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(ports.terminateHungRenderer).not.toHaveBeenCalled();
    expect(ports.reload).not.toHaveBeenCalled();
  });

  it('选择等待时保留输入，仍卡住时再选择重载只重启一次，不误计为连续崩溃', async () => {
    const { recovery, ports } = createWindow();
    recovery.rendererGone('crashed', false);
    recovery.firstPaintReady();
    ports.askWhenHung.mockResolvedValueOnce('wait');
    recovery.unresponsive();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ports.terminateHungRenderer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ports.askWhenHung).toHaveBeenCalledTimes(2);
    expect(ports.terminateHungRenderer).toHaveBeenCalledOnce();
    recovery.rendererGone('killed', false);
    expect(ports.askAfterCrash).not.toHaveBeenCalled();
    expect(ports.reload).toHaveBeenCalledTimes(2);
  });

  it('卡顿期间崩溃，旧询问随进程消失，不能继续打断新页面', async () => {
    const { recovery, ports } = createWindow();
    ports.askWhenHung.mockResolvedValueOnce('wait');
    recovery.unresponsive();
    vi.advanceTimersByTime(10_000);
    recovery.rendererGone('crashed', false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ports.reload).toHaveBeenCalledOnce();
    expect(ports.askWhenHung).toHaveBeenCalledOnce();
  });
});
