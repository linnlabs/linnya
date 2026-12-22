import { createHash, randomUUID } from 'node:crypto';
import {
  IconLibraryItemSchema,
  IconLibraryNameSchema,
  type IconLibraryItem,
} from '@app/schemas/icon-library';
import {
  type IconLibrary,
  type IconLibraryContentResult,
  type IconLibraryDependencies,
  type IconLibraryFailure,
  type IconLibraryItemResult,
} from '../definitions/iconLibrary';
import type { IconPreviewSource } from '../definitions/iconPreview';
import { prepareIconContent } from './prepareIconContent';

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
      const prepared = await prepareIconContent({
        bytes: input.bytes,
        maxBitmapBytes: dependencies.maxBitmapBytes,
        maxBitmapPixels: dependencies.maxBitmapPixels,
        imageProcessor: dependencies.imageProcessor,
      });
      if (prepared.status === 'failed') return prepared.failure;
      const contentSha256 = createHash('sha256').update(prepared.content).digest('hex');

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
          mediaType: prepared.mediaType,
          tintable: prepared.tintable,
          createdAt: dependencies.now(),
          removedAt: null,
        });
        dependencies.store.insertItem({ item, contentSha256, content: prepared.content });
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
      return { status: 'ok', mediaType: item.mediaType, tintable: item.tintable, bytes: record.content };
    },

    async preview(files) {
      const sources: IconPreviewSource[] = [];
      for (const file of files) {
        const prepared = await prepareIconContent({
          bytes: file.bytes,
          maxBitmapBytes: dependencies.maxBitmapBytes,
          maxBitmapPixels: dependencies.maxBitmapPixels,
          imageProcessor: dependencies.imageProcessor,
        });
        if (prepared.status === 'failed') {
          return { status: 'failed', reference: file.reference, failure: prepared.failure };
        }
        sources.push({
          reference: file.reference,
          mediaType: prepared.mediaType,
          tintable: prepared.tintable,
          content: prepared.content,
        });
      }
      const png = await dependencies.previewRenderer.render(sources);
      return {
        status: 'ok',
        png,
        items: sources.map(source => ({
          reference: source.reference,
          mediaType: source.mediaType,
          tintable: source.tintable,
        })),
      };
    },
  };
}
