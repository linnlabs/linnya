import { watch, type Ref } from 'vue';
import type { BaseGrid } from '../grid';
import type { BaseView } from '../../../shared/definitions/view';

export function useViewFind(
  grid: Readonly<Ref<InstanceType<typeof BaseGrid> | null>>,
  view: () => BaseView | undefined,
  save: (text: string) => void
) {
  watch(
    [grid, () => view()?.id, () => view()?.findText ?? ''],
    ([instance, id, text], [oldInstance, oldId, oldText]) => {
      if (!instance) return;
      const state = instance.getFindState();
      // 连续输入时较早的提交先到达。草稿已前进就保留它，真正切换视图才重新载入查找词。
      if (
        instance === oldInstance &&
        (id === oldId || !oldId) &&
        state.open &&
        state.query !== oldText
      )
        return;
      if (text && state.query !== text) instance.setFindQuery(text);
      else if (!text && state.query) instance.closeFind();
    },
    { flush: 'post' }
  );
  watch(
    () => JSON.stringify(grid.value?.getGroups().map(group => [group.keyId, group.count])),
    () => {
      const state = grid.value?.getFindState();
      // 组的计数异步到达，跨组查找必须等网格有了组内序号才能定位。
      if (view()?.group && state?.open && state.query) grid.value?.setFindQuery(state.query);
    },
    { flush: 'post' }
  );
  return {
    find(text: string) {
      grid.value?.setFindQuery(text);
      save(text);
    },
    closeFind() {
      grid.value?.closeFind();
      save('');
    },
  };
}
