import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MARKDOWN_DOCUMENT_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/document.schema';
import { PENDING_REVISION_SCHEMAS } from 'src/domains/markdown/features/document-storage/infrastructure/sqlite/schemas/blocks/pending-revision.schema';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';
import { WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/node-text-snapshot.schema';
import { DocumentVersionDiffError } from 'src/domains/document-history';
import { createMarkdownVersionDiffCapability } from '../index';

function docJson(heading: string, paragraph: string): string {
  return JSON.stringify({
    type: 'doc',
    content: [
      {
        type: 'rootBlock',
        attrs: { id: 'rb-1' },
        content: [{ type: 'headingBlock', attrs: { id: 'hb-1', blockType: 'heading', level: 1 }, content: [{ type: 'text', text: heading }] }],
      },
      {
        type: 'rootBlock',
        attrs: { id: 'rb-2' },
        content: [{ type: 'baseBlock', attrs: { id: 'bb-2', blockType: 'base' }, content: [{ type: 'text', text: paragraph }] }],
      },
    ],
  });
}

describe('createMarkdownVersionDiffCapability (real SQLite)', () => {
  let db: Database.Database;
  let context: { readonly databaseService: { getDb(): Database.Database } };

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    for (const sql of [
      ...CORE_SCHEMAS,
      ...WORKSPACE_NODE_TEXT_SNAPSHOT_SCHEMAS,
      ...MARKDOWN_DOCUMENT_SCHEMAS,
      ...PENDING_REVISION_SCHEMAS,
    ]) {
      db.exec(sql);
    }
    context = { databaseService: { getDb: () => db } };
    db.prepare('INSERT INTO projects(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('proj-1', 'Markdown Test', 1, 1);
    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('doc-1', 'proj-1', 'document', 'notes', 1, 1);
    db.prepare('INSERT INTO workspace_nodes(id, project_id, type, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('doc-corrupt', 'proj-1', 'document', 'corrupt', 1, 1);
    db.prepare(`
      INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `).run('v1', 'doc-1', 1, docJson('Title', 'Alpha line.'), 18, 1000);
    db.prepare(`
      INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `).run('v2', 'doc-1', 2, docJson('Title', 'Beta line.'), 17, 2000);
  });

  afterEach(() => {
    db.close();
  });

  it('compares committed versions consistently regardless of pending revision additions/removals', async () => {
    const capability = createMarkdownVersionDiffCapability(db);
    const beforePending = await capability.resolveAndReadDiffPair({
      documentId: 'doc-1',
      from: { kind: 'previous_retained' },
      to: { kind: 'current' },
      mode: 'normalized',
      context,
    });

    db.prepare(`
      INSERT INTO markdown_block_pending_revisions(
        id, revision, document_node_id, target_block_id, new_markdown, source, operation, meta_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run('pend-1', 1, 'doc-1', 'rb-2', 'Uncommitted draft text', 'ai', 'update', '{}', 3000, 3000);

    const withPending = await capability.resolveAndReadDiffPair({
      documentId: 'doc-1',
      from: { kind: 'previous_retained' },
      to: { kind: 'current' },
      mode: 'normalized',
      context,
    });

    expect(withPending.beforeText).toBe(beforePending.beforeText);
    expect(withPending.afterText).toBe(beforePending.afterText);
    expect(withPending.beforeText).not.toContain('Uncommitted draft text');
    expect(withPending.afterText).not.toContain('Uncommitted draft text');
    expect(withPending.hasPendingChanges).toBe(true);
    expect(withPending.domainSummary?.payload).toMatchObject({ pendingRevisionCount: 1 });
    expect(withPending.from.revisionKind).toBeUndefined();

    const retained = await capability.listRetained({ documentId: 'doc-1', context });
    expect(retained.hasPendingChanges).toBe(true);
    expect(retained.versions.map(v => v.order)).toEqual([2, 1]);
  });

  it('supports raw mode canonical JSON and isolates corrupted snapshot rows to version_corrupt', async () => {
    const capability = createMarkdownVersionDiffCapability(db);
    const raw = await capability.resolveAndReadDiffPair({
      documentId: 'doc-1',
      from: { kind: 'order', order: 1 },
      to: { kind: 'order', order: 2 },
      mode: 'raw',
      context,
    });
    expect(raw.comparedScope).toBe('committed_document_json');
    expect(JSON.parse(raw.beforeText)).toMatchObject({ type: 'doc' });

    db.prepare(`
      INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `).run('c1', 'doc-corrupt', 1, docJson('OK', 'fine'), 10, 100);
    db.prepare(`
      INSERT INTO document_versions(id, node_id, version_number, content_json, char_count, created_at, author_id)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `).run('c2', 'doc-corrupt', 2, '{broken-json', 12, 200);

    let captured: unknown;
    try {
      await capability.resolveAndReadDiffPair({
        documentId: 'doc-corrupt',
        from: { kind: 'previous_retained' },
        to: { kind: 'current' },
        mode: 'normalized',
        context,
      });
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(DocumentVersionDiffError);
    expect(captured).toMatchObject<Partial<DocumentVersionDiffError>>({ code: 'version_corrupt' });
  });
});
