import { afterEach, describe, expect, it, vi } from 'vitest';

import { createMarkdownParseScheduler, type MarkdownParseInput } from './createMarkdownParseScheduler';

const streaming = (markdown: string): MarkdownParseInput => ({ markdown, contentComplete: false });
const complete = (markdown: string): MarkdownParseInput => ({ markdown, contentComplete: true });

describe('conversation Markdown parse scheduler', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('flushes pending content at the settled boundary without a delayed second commit', () => {
    vi.useFakeTimers();
    const parse = vi.fn();
    const scheduler = createMarkdownParseScheduler({ throttleMs: 50, parse });

    scheduler.update(streaming('final answer'), 'throttled');
    scheduler.update(complete('final answer'), 'immediate');

    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenLastCalledWith(complete('final answer'), 'immediate');
    vi.runAllTimers();
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('does not resubmit the same body in the same completion state', () => {
    const parse = vi.fn();
    const scheduler = createMarkdownParseScheduler({ throttleMs: 50, parse });

    scheduler.update(complete('stable answer'), 'immediate');
    scheduler.update(complete('stable answer'), 'immediate');

    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('reparses an unchanged body once when it becomes complete', () => {
    // 流式时文末未闭合的 `**` 显示为加粗；写完后同一段文字要按原文重新解析。
    const parse = vi.fn();
    const scheduler = createMarkdownParseScheduler({ throttleMs: 50, parse });

    scheduler.update(streaming('limit 2**32'), 'immediate');
    scheduler.update(complete('limit 2**32'), 'immediate');
    scheduler.update(complete('limit 2**32'), 'immediate');

    expect(parse).toHaveBeenCalledTimes(2);
    expect(parse).toHaveBeenLastCalledWith(complete('limit 2**32'), 'immediate');
  });

  it('buffers only the latest streaming body while suspended and flushes once on resume', () => {
    vi.useFakeTimers();
    const parse = vi.fn();
    const scheduler = createMarkdownParseScheduler({ throttleMs: 50, parse });

    scheduler.setSuspended(true);
    scheduler.update(streaming('first'), 'throttled');
    scheduler.update(streaming('first second'), 'throttled');
    vi.advanceTimersByTime(200);

    expect(parse).not.toHaveBeenCalled();

    scheduler.setSuspended(false);

    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenLastCalledWith(streaming('first second'), 'immediate');
  });

  it('cancels an armed throttle when width motion begins', () => {
    vi.useFakeTimers();
    const parse = vi.fn();
    const scheduler = createMarkdownParseScheduler({ throttleMs: 50, parse });

    scheduler.update(streaming('before resize'), 'throttled');
    scheduler.setSuspended(true);
    scheduler.update(streaming('during resize'), 'throttled');
    vi.advanceTimersByTime(200);

    expect(parse).not.toHaveBeenCalled();

    scheduler.setSuspended(false);
    vi.runAllTimers();

    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse).toHaveBeenLastCalledWith(streaming('during resize'), 'immediate');
  });

  it('does not flush buffered Markdown after disposal', () => {
    const parse = vi.fn();
    const scheduler = createMarkdownParseScheduler({ throttleMs: 50, parse });

    scheduler.setSuspended(true);
    scheduler.update(streaming('orphaned'), 'throttled');
    scheduler.dispose();
    scheduler.setSuspended(false);

    expect(parse).not.toHaveBeenCalled();
  });

  it('throttleMs 可以是函数：每次调度前读取最新间隔', () => {
    vi.useFakeTimers();
    const parse = vi.fn();
    let interval = 16;
    const scheduler = createMarkdownParseScheduler({ throttleMs: () => interval, parse });

    scheduler.update(streaming('a'), 'throttled');
    vi.advanceTimersByTime(15);
    expect(parse).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(parse).toHaveBeenLastCalledWith(streaming('a'), 'throttled');

    interval = 50;
    scheduler.update(streaming('ab'), 'throttled');
    vi.advanceTimersByTime(49);
    expect(parse).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(parse).toHaveBeenLastCalledWith(streaming('ab'), 'throttled');
  });
});
