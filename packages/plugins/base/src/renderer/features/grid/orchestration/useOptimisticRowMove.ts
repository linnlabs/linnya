import { shallowRef } from 'vue';
import { previousRowIndexForMove, type GridRowMove } from '../functions/gridStructureOps';

export function useOptimisticRowMove() {
  const move = shallowRef<GridRowMove>();
  let writing = false;

  return {
    deferRefresh() {
      return writing;
    },
    sourceIndex(index: number, section?: GridRowMove['section']) {
      const plan = move.value;
      if (!plan || plan.section?.keyId !== section?.keyId) return index;
      // 折叠其他组可以改变本组的扁平位置，乐观顺序仍以原组首行为基准。
      const offset = (section?.firstDataFlatIndex ?? 0) - (plan.section?.firstDataFlatIndex ?? 0);
      return previousRowIndexForMove(index - offset, plan) + offset;
    },
    begin(plan: GridRowMove, reconcile: () => void): ((confirmed: boolean) => void) | false {
      if (move.value) return false;
      writing = true;
      move.value = plan;
      return confirmed => {
        writing = false;
        if (!confirmed) move.value = undefined;
        reconcile();
      };
    },
    acceptWindow() {
      if (!writing) move.value = undefined;
    },
  };
}
