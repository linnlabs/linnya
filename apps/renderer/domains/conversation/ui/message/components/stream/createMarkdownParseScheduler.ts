import { createTimer } from '@linnya/renderer-ui';

export type MarkdownParseReason = 'immediate' | 'throttled';

export interface MarkdownParseInput {
  readonly markdown: string;
  /** 正文是否已写完。写完后文末的半成品标记（如未闭合的 `**`）要按原文显示，见 stream-markdown-parser。 */
  readonly contentComplete: boolean;
}

export interface MarkdownParseScheduler {
  update(input: MarkdownParseInput, mode: MarkdownParseReason): void;
  /**
   * 暂停期间只保留最新正文，不解析、不提交 AST；恢复时立即提交一次最新正文。
   * 用于让流式 Markdown DOM 更新避开内容列连续变宽/变窄的布局事务。
   */
  setSuspended(suspended: boolean): void;
  dispose(): void;
}

/**
 * 会话 Markdown 的解析调度合同。
 *
 * streaming 结束是一个正式提交边界：必须立即取消尚未执行的节流任务并解析最新正文。
 * 同一正文、同一完成状态一旦提交过 AST，就不再提交。正文写完时即使文字没变也要再解析一次：
 * 流式时文末的半成品标记按“正在打字”显示，写完后要按原文显示；渲染端按块复用节点，
 * 没变化的块保持原对象，不会让 Vue 替换整组节点或触发虚拟行二次测量。
 */
export function createMarkdownParseScheduler(input: {
  /** 节流间隔；传函数时每次调度前读取，用于按实际解析耗时自适应。 */
  readonly throttleMs: number | (() => number);
  readonly parse: (input: MarkdownParseInput, reason: MarkdownParseReason) => void;
}): MarkdownParseScheduler {
  let lastParsed: MarkdownParseInput | null = null;
  let pending: MarkdownParseInput | null = null;
  const timer = createTimer();
  let suspended = false;
  let disposed = false;

  const isLastParsed = (next: MarkdownParseInput): boolean =>
    lastParsed?.markdown === next.markdown && lastParsed.contentComplete === next.contentComplete;

  const commit = (next: MarkdownParseInput, reason: MarkdownParseReason): void => {
    if (isLastParsed(next)) return;
    input.parse(next, reason);
    lastParsed = next;
  };

  return {
    update(next, mode) {
      if (disposed) return;
      pending = next;
      if (suspended) {
        timer.cancel();
        return;
      }
      if (mode === 'immediate') {
        timer.cancel();
        pending = null;
        commit(next, 'immediate');
        return;
      }

      if (isLastParsed(next) || timer.pending) return;
      timer.start(() => {
        const latest = pending;
        pending = null;
        if (latest !== null) commit(latest, 'throttled');
      }, typeof input.throttleMs === 'function' ? input.throttleMs() : input.throttleMs);
    },
    setSuspended(nextSuspended) {
      if (disposed || suspended === nextSuspended) return;
      suspended = nextSuspended;
      if (suspended) {
        timer.cancel();
        return;
      }

      const latest = pending;
      pending = null;
      if (latest !== null) commit(latest, 'immediate');
    },
    dispose() {
      disposed = true;
      timer.cancel();
      pending = null;
    },
  };
}
