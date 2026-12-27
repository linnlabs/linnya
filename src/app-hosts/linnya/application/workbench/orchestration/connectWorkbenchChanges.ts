/** 事实变化常连着写（开始、提问、结束；Agent 批量改任务表），合并成一次。半秒对“需要你”的数字已经够快。 */
const CHANGE_DELAY_MS = 500;
/** 工具步骤一次运行能换很多次，看得见“在做什么”即可，不逐次跟。 */
const STEP_DELAY_MS = 1000;

export interface WorkbenchChangeSources {
  /** 会改变计数或条目的事实；可以有多个来源，返回各自的断开函数。 */
  readonly subscribe: readonly ((listener: () => void) => () => void)[];
  /** 只影响“正在做什么”的工具步骤。 */
  readonly subscribeSteps: (listener: () => void) => () => void;
}

/**
 * 把各来源的失效通知合并成发给界面的“重读工作台”信号。只说是否仅步骤变了，不带内容。
 * 这里不读任何数据：步骤变化时由界面决定读不读，没人在看工作台就不读。
 */
export function connectWorkbenchChanges(input: WorkbenchChangeSources & {
  readonly publish: (stepOnly: boolean) => void;
  readonly onPublishFailure: (error: unknown) => void;
}): () => void {
  const timers = new Map<boolean, ReturnType<typeof setTimeout>>();
  const schedule = (stepOnly: boolean, delay: number): void => {
    if (timers.has(stepOnly)) return;
    const timer = setTimeout(() => {
      timers.delete(stepOnly);
      try {
        input.publish(stepOnly);
      } catch (error: unknown) {
        input.onPublishFailure(error);
      }
    }, delay);
    timer.unref?.();
    timers.set(stepOnly, timer);
  };
  const disconnects = [
    ...input.subscribe.map(subscribe => subscribe(() => schedule(false, CHANGE_DELAY_MS))),
    input.subscribeSteps(() => schedule(true, STEP_DELAY_MS)),
  ];
  return () => {
    for (const disconnect of disconnects) disconnect();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  };
}
