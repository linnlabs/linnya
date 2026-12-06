import type { DocumentBacklinkMention } from '@app/schemas';
import type { BacklinkOccurrenceTarget, BacklinksPanelPort, BacklinksPanelScope } from '../definitions/backlinksPanel';
import type { createBacklinksPanelState } from '../store/backlinksPanelState';

export function createBacklinksPanelController(
  scope: BacklinksPanelScope,
  store: ReturnType<typeof createBacklinksPanelState>,
  port: BacklinksPanelPort
) {
  let generation = 0;
  const closed = () => store.state.value.phase === 'closed';
  async function load(): Promise<void> {
    if (closed()) return;
    const ticket = ++generation;
    store.set({ ...store.state.value, phase: 'loading', error: false });
    try {
      const response = await port.list(scope);
      if (generation !== ticket) return;
      store.set({ ...store.state.value, ...response, phase: 'ready', error: false });
    } catch {
      if (generation === ticket) store.set({ ...store.state.value, phase: 'failed', error: true });
    }
  }
  const unsubscribe = port.subscribe(() => {
    void load();
  });
  return {
    load,
    async open(target: BacklinkOccurrenceTarget): Promise<void> {
      try {
        await port.open(target);
      } catch {
        if (!closed()) store.set({ ...store.state.value, error: true });
      }
    },
    /**
     * 设为引用改的是来源正文；没改成（那一段有待处理修订、文字已改、来源不在了）时留一句原因。
     * 无论结果如何都重读列表：成功时这一处转为正式引用，同一段里其余提及的序号也跟着变了。
     */
    async link(mention: DocumentBacklinkMention): Promise<void> {
      if (closed()) return;
      store.set({ ...store.state.value, linking: true, linkNotice: null, error: false });
      try {
        const { status } = await port.link({ ...scope, sourceDocumentId: mention.sourceDocumentId, blockId: mention.blockId, ordinal: mention.ordinal });
        if (closed()) return;
        store.set({ ...store.state.value, linking: false, linkNotice: status === 'linked' ? null : status });
      } catch {
        if (closed()) return;
        store.set({ ...store.state.value, linking: false, error: true });
      }
      await load();
    },
    close(): void {
      generation++;
      unsubscribe();
      store.set({ ...store.state.value, phase: 'closed', references: [], mentions: [] });
    },
  };
}
