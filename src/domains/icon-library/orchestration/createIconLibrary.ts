import { createHash, randomUUID } from 'node:crypto';
import {
  IconLibraryItemSchema,
  IconLibraryNameSchema,
  type IconLibraryItem,
} from '@app/schemas/icon-library';
import {
  ICON_LIBRARY_SVG_MAX_BYTES,
  type IconLibrary,
  type IconLibraryContentResult,
  type IconLibraryDependencies,
  type IconLibraryFailure,
  type IconLibraryItemResult,
} from '../definitions/iconLibrary';
import { detectIconSourceFormat } from '../functions/iconLibraryRules';

function notFound(): IconLibraryFailure {
  return { status: 'failed', code: 'not_found' };
}

function okItem(item: IconLibraryItem): IconLibraryItemResult {
  return { status: 'ok', item: IconLibraryItemSchema.parse(item) };
}

export function createIconLibrary(dependencies: IconLibraryDependencies): IconLibrary {
  const newId = dependencies.newId ?? randomUUID;

  return {
    async import(input) {
      const name = IconLibraryNameSchema.parse(input.name);
      const bytes = new Uint8Array(input.bytes);
      const format = detectIconSourceFormat(bytes);
      if (format === null) {
        return { status: 'failed', code: 'unsupported_format' };
      }
      if (format === 'svg' && bytes.byteLength > ICON_LIBRARY_SVG_MAX_BYTES) {
        return { status: 'failed', code: 'too_large', limitBytes: ICON_LIBRARY_SVG_MAX_BYTES };
      }
      if (format !== 'svg' && bytes.byteLength > dependencies.maxBitmapBytes) {
        return { status: 'failed', code: 'too_large', limitBytes: dependencies.maxBitmapBytes };
      }

      const processed = await dependencies.imageProcessor.process({
        bytes,
        format,
        maxBitmapPixels: dependencies.maxBitmapPixels,
      });
      if (processed.status === 'failed') return processed;

      // SVG 原样保存，不改写、不清洗：界面永远用 <img> 或 CSS 蒙版显示，浏览器以图片方式打开时
      // 不执行脚本、不加载外部资源；任何调用方都不得把它插进页面 DOM，否则存储的脚本会在宿主页面执行。
      const content = processed.mediaType === 'image/svg+xml' ? bytes : processed.content;
      const contentSha256 = createHash('sha256').update(content).digest('hex');

      return dependencies.store.writeTransaction(() => {
        const existing = dependencies.store.findByContentSha256(contentSha256);
        if (existing !== null) {
          if (existing.item.removedAt === null) {
            return okItem(existing.item);
          }
          dependencies.store.restoreItem(existing.item.id, name);
          return okItem({ ...existing.item, name, removedAt: null });
        }

        const item = IconLibraryItemSchema.parse({
          id: newId(),
          name,
          mediaType: processed.mediaType,
          tintable: processed.tintable,
          createdAt: dependencies.now(),
          removedAt: null,
        });
        dependencies.store.insertItem({ item, contentSha256, content });
        return okItem(item);
      });
    },

    rename(input) {
      const name = IconLibraryNameSchema.parse(input.name);
      return dependencies.store.writeTransaction(() => {
        const existing = dependencies.store.readItem(input.id);
        if (existing === null) return notFound();
        dependencies.store.updateName(input.id, name);
        return okItem({ ...existing.item, name });
      });
    },

    remove(input) {
      return dependencies.store.writeTransaction(() => {
        const existing = dependencies.store.readItem(input.id);
        if (existing === null) return notFound();
        if (existing.item.removedAt !== null) return okItem(existing.item);
        const removedAt = dependencies.now();
        dependencies.store.markRemoved(input.id, removedAt);
        return okItem({ ...existing.item, removedAt });
      });
    },

    list() {
      return dependencies.store.listActiveItems().map(record => IconLibraryItemSchema.parse(record.item));
    },

    read(id) {
      const record = dependencies.store.readItem(id);
      return record === null ? notFound() : okItem(record.item);
    },

    readContent(id): IconLibraryContentResult {
      const record = dependencies.store.readContent(id);
      if (record === null) return notFound();
      const item = IconLibraryItemSchema.parse(record.item);
      return { status: 'ok', mediaType: item.mediaType, bytes: record.content };
    },
  };
}
