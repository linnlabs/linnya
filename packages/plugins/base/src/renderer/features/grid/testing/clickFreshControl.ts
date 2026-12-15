import { expect, vi } from 'vitest';

/**
 * 点一个可能刚挂上的控件。
 *
 * Vue 给每个事件监听记下挂上的时刻（毫秒），事件经过的第一个监听再给事件盖上时间戳；
 * 后面的监听发现事件时间不晚于自己挂上的时刻，就当成“让自己挂载的那次事件”丢掉。
 * 控件外层有 click.capture（例如生成弹窗的图片设置区）时，捕获阶段先盖了戳，
 * 同一毫秒里挂上的触发器就收不到这次点击，菜单不打开。真人点不了这么快，测试才会撞上：
 * 先等时钟走过拿到控件的那一毫秒再点，不靠重试或加大超时。
 */
export async function clickFreshControl(control: HTMLElement): Promise<void> {
  const seenAt = Date.now();
  await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(seenAt));
  control.click();
}
