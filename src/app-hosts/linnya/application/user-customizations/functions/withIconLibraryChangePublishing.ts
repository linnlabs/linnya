import type { IconLibrary } from 'src/domains/icon-library';

/** 给图标库包上变化推送：新增、恢复、改名、移除才通知，重复导入或重复移除不通知。 */
export function withIconLibraryChangePublishing(service: IconLibrary, publish: () => void): IconLibrary {
  const listed = () => service.list().map(item => `${item.id}/${item.name}`).join('\n');
  function publishIfListChanged(before: string): void {
    if (listed() !== before) publish();
  }
  return {
    ...service,
    async import(input) {
      const before = listed();
      const result = await service.import(input);
      publishIfListChanged(before);
      return result;
    },
    rename(input) {
      const before = listed();
      const result = service.rename(input);
      publishIfListChanged(before);
      return result;
    },
    remove(input) {
      const before = listed();
      const result = service.remove(input);
      publishIfListChanged(before);
      return result;
    },
  };
}
