import { shallowRef } from 'vue';
import {
  nextRowIndexForMove,
  previousRowIndexForMove,
  type GridRowMove,
} from '../functions/gridStructureOps';

export function useOptimisticRowMove(options: {
  readonly sectionStart: (keyId: string) => number | undefined;
  readonly moveSelection: (moveIndex: (index: number) => number) => void;
}) {
  const move = shallowRef<GridRowMove>();
  let writing = false;

  function moveSelection(plan: GridRowMove, project: typeof previousRowIndexForMove): void {
    const section = plan.section;
    const currentStart = section ? options.sectionStart(section.keyId) : 0;
    if (currentStart === undefined) return;
    const offset = currentStart - (section?.firstDataFlatIndex ?? 0);
    options.moveSelection(index => project(index - offset, plan) + offset);
  }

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
      moveSelection(plan, nextRowIndexForMove);
      return confirmed => {
        writing = false;
        if (!confirmed) {
          move.value = undefined;
          moveSelection(plan, previousRowIndexForMove);
        }
        reconcile();
      };
    },
    acceptWindow() {
      if (!writing) move.value = undefined;
    },
  };
}
