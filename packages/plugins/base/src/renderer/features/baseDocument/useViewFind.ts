import { watch, type Ref } from 'vue';
import type { BaseGrid } from '../grid';
import type { BaseView } from '../../../shared/definitions/view';

type GridHandle = InstanceType<typeof BaseGrid>;
type FindHandle = Pick<GridHandle, 'getFindState' | 'setFindQuery' | 'closeFind' | 'focusContent'>;

export function useViewFind(
  active: Readonly<Ref<FindHandle | null>>,
  gridGroups: () => ReturnType<GridHandle['getGroups']> | undefined,
  view: () => BaseView | undefined,
  save: (text: string) => void
) {
  watch(
    [active, () => view()?.id, () => view()?.findText ?? ''],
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
    () => JSON.stringify(gridGroups()?.map(group => [group.keyId, group.count])),
    () => {
      const state = active.value?.getFindState();
      // 组的计数异步到达，跨组查找必须等网格有了组内序号才能定位。
      if (view()?.group && state?.open && state.query) active.value?.setFindQuery(state.query);
    },
    { flush: 'post' }
  );
  return {
    find(text: string) {
      active.value?.setFindQuery(text);
      save(text);
    },
    closeFind() {
      active.value?.closeFind();
      // 查找框随即消失，不交还焦点就会掉到页面，方向键和撤销都没反应。
      active.value?.focusContent();
      save('');
    },
  };
}
