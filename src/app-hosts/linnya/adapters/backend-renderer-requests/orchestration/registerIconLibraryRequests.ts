import * as contract from '@app/schemas/icon-library-requests';
import type { IconLibrary } from 'src/domains/icon-library';
import type { BackendRendererRequestRegistryPort } from '../definitions/backendRendererRequest';

export function registerIconLibraryRequests(
  iconLibrary: IconLibrary,
  registry: BackendRendererRequestRegistryPort,
): void {
  registry.handle(contract.ICON_LIBRARY_LIST_CHANNEL, request => {
    contract.IconLibraryListRequestSchema.parse(request ?? {});
    return contract.IconLibraryListResultSchema.parse({ items: iconLibrary.list() });
  });
  registry.handle(contract.ICON_LIBRARY_READ_CHANNEL, request => {
    const { ids } = contract.IconLibraryReadRequestSchema.parse(request);
    const items: contract.IconLibraryReadItem[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const outcome = iconLibrary.readContent(id);
      if (outcome.status === 'failed') {
        missing.push(id);
        continue;
      }
      items.push({
        id,
        media_type: outcome.mediaType,
        tintable: outcome.tintable,
        data_url: `data:${outcome.mediaType};base64,${Buffer.from(outcome.bytes).toString('base64')}`,
      });
    }
    return contract.IconLibraryReadResultSchema.parse({ items, missing });
  });
  registry.handle(contract.ICON_LIBRARY_IMPORT_CHANNEL, async request => {
    const { name, bytes } = contract.IconLibraryImportRequestSchema.parse(request);
    return contract.IconLibraryItemResultSchema.parse(await iconLibrary.import({ name, bytes }));
  });
  registry.handle(contract.ICON_LIBRARY_RENAME_CHANNEL, request => {
    const { id, name } = contract.IconLibraryRenameRequestSchema.parse(request);
    return contract.IconLibraryItemResultSchema.parse(iconLibrary.rename({ id, name }));
  });
  registry.handle(contract.ICON_LIBRARY_REMOVE_CHANNEL, request => {
    const { id } = contract.IconLibraryRemoveRequestSchema.parse(request);
    return contract.IconLibraryItemResultSchema.parse(iconLibrary.remove({ id }));
  });
}
