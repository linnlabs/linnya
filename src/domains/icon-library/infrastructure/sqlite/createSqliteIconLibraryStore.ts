import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { IconLibraryItemSchema, type IconLibraryItem } from '@app/schemas/icon-library';
import { createWorkspaceWriteTransaction } from '../../../../infra/sqlite/workspaceWriteTransaction';
import type {
  IconLibraryItemWriteRecord,
  IconLibraryStorePort,
  StoredIconLibraryContent,
  StoredIconLibraryItem,
} from '../../definitions/iconLibrary';

interface ItemRow {
  readonly id: string;
  readonly name: string;
  readonly media_type: string;
  readonly tintable: number;
  readonly content_sha256: string;
  readonly created_at: number;
  readonly removed_at: number | null;
}

interface ContentRow extends ItemRow {
  readonly content: Buffer | string | null;
}

const ITEM_COLUMNS = 'id, name, media_type, tintable, content_sha256, created_at, removed_at';

function parseTintable(value: number): boolean {
  if (value === 0) return false;
  if (value === 1) return true;
  throw new Error(`icon_library_items 的 tintable 损坏: ${String(value)}`);
}

/** 库里的行由本仓储写入；读回仍按合同解析，坏行直接报错，不猜补。 */
function mapStoredItem(row: ItemRow): StoredIconLibraryItem {
  if (!/^[a-f0-9]{64}$/u.test(row.content_sha256)) {
    throw new Error(`icon_library_items ${row.id} 的 content_sha256 损坏`);
  }
  const item: IconLibraryItem = IconLibraryItemSchema.parse({
    id: row.id,
    name: row.name,
    mediaType: row.media_type,
    tintable: parseTintable(row.tintable),
    createdAt: row.created_at,
    removedAt: row.removed_at,
  });
  return { item, contentSha256: row.content_sha256 };
}

export function createSqliteIconLibraryStore(db: Database.Database): IconLibraryStorePort {
  const selectItem = db.prepare<[string], ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM icon_library_items WHERE id = ?`,
  );
  const selectContent = db.prepare<[string], ContentRow>(
    `SELECT ${ITEM_COLUMNS}, content FROM icon_library_items WHERE id = ?`,
  );
  const selectByHash = db.prepare<[string], ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM icon_library_items WHERE content_sha256 = ?`,
  );
  const selectActive = db.prepare<[], ItemRow>(
    `SELECT ${ITEM_COLUMNS} FROM icon_library_items
     WHERE removed_at IS NULL
     ORDER BY created_at DESC, id ASC`,
  );
  const insertItem = db.prepare<[
    string,
    string,
    string,
    number,
    Buffer,
    string,
    number,
    number | null,
  ]>(
    `INSERT INTO icon_library_items
     (id, name, media_type, tintable, content, content_sha256, created_at, removed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateName = db.prepare<[string, string]>(
    'UPDATE icon_library_items SET name = ? WHERE id = ?',
  );
  const markRemoved = db.prepare<[number, string]>(
    'UPDATE icon_library_items SET removed_at = ? WHERE id = ?',
  );
  const restoreItem = db.prepare<[string, string]>(
    'UPDATE icon_library_items SET name = ?, removed_at = NULL WHERE id = ?',
  );

  function insert(record: IconLibraryItemWriteRecord): void {
    const item = IconLibraryItemSchema.parse(record.item);
    insertItem.run(
      item.id,
      item.name,
      item.mediaType,
      item.tintable ? 1 : 0,
      Buffer.from(record.content),
      record.contentSha256,
      item.createdAt,
      item.removedAt,
    );
  }

  function readContent(id: string): StoredIconLibraryContent | null {
    const row = selectContent.get(id);
    if (!row) return null;
    const stored = mapStoredItem(row);
    if (!Buffer.isBuffer(row.content)) {
      throw new Error(`icon_library_items ${id} 的 content 不是 BLOB`);
    }
    const digest = createHash('sha256').update(row.content).digest('hex');
    if (digest !== row.content_sha256) {
      throw new Error(`icon_library_items ${id} 的 content 与 content_sha256 不一致`);
    }
    return { ...stored, content: new Uint8Array(row.content) };
  }

  return {
    writeTransaction<T>(operation: () => T): T {
      return createWorkspaceWriteTransaction(db, operation)();
    },
    readItem(id) {
      const row = selectItem.get(id);
      return row ? mapStoredItem(row) : null;
    },
    readContent,
    findByContentSha256(sha256) {
      const row = selectByHash.get(sha256);
      return row ? mapStoredItem(row) : null;
    },
    listActiveItems() {
      return selectActive.all().map(mapStoredItem);
    },
    insertItem: insert,
    updateName(id, name) {
      updateName.run(name, id);
    },
    markRemoved(id, removedAt) {
      markRemoved.run(removedAt, id);
    },
    restoreItem(id, name) {
      restoreItem.run(name, id);
    },
  };
}
