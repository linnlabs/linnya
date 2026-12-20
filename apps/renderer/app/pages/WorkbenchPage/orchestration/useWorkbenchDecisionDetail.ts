import { onBeforeUnmount, ref, shallowRef } from 'vue';
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { DecisionCardPort } from '@/domains/conversation/features/decision-cards';

/** 详情随卡号挂载，工具换步等引起的汇总刷新不重复打开材料。 */
export function useWorkbenchDecisionDetail(
  cardId: string,
  port: DecisionCardPort,
  onAnswered: () => void,
) {
  const card = shallowRef<DecisionCard | null>(null);
  const failed = ref(false);
  const controller = new AbortController();
  onBeforeUnmount(() => controller.abort());

  async function read(): Promise<void> {
    failed.value = false;
    try {
      card.value = await port.read(cardId, controller.signal);
    } catch (error: unknown) {
      if (controller.signal.aborted) return;
      failed.value = true;
      console.warn('[workbench] 读取决策卡失败', { cardId, error });
    }
  }

  function update(latest: DecisionCard): void {
    // 汇总没有材料版本。退回时直接展示服务端刚核对的那一份，下一次确认才对应用户所见。
    card.value = latest;
  }

  // 切换条目或汇总先到都会卸载卡片，完成通知跟随提交回执，材料变更仍由卡片的 updated 交回。
  const detailPort: DecisionCardPort = {
    ...port,
    async answer(id, request) {
      const result = await port.answer(id, request);
      if (result.card.status !== 'open') onAnswered();
      return result;
    },
  };

  void read();
  return { card, failed, read, update, detailPort };
}
