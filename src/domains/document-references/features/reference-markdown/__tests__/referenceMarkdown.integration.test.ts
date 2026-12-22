import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { parseMarkdownDocument, serializeMarkdownDocument } from '@linnya/markdown-document-core';
import { createDocumentReferenceMarkdownRuntime, clearDocumentReferenceMarkdownReader } from 'src/plugin-sdk/backend/documentReferences';
import type { JsonValue } from '@app/schemas';
import { CORE_SCHEMAS } from 'src/features/workspace/infrastructure/sqlite/schemas/core.schema';

const tagged: JsonValue = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'documentReference', attrs: { documentId: 'target', referenceId: 'ref-1' } }] }] };
function fixture() {
  const database = new Database(':memory:');
  for (const ddl of CORE_SCHEMAS) database.exec(ddl);
  for (const id of ['project', 'other', 'other-project']) database.prepare('INSERT INTO projects(id,name,created_at,updated_at) VALUES (?,?,1,1)').run(id, id);
  const insert = database.prepare('INSERT INTO workspace_nodes(id, project_id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)');
  insert.run('source', 'project', 'Source.md', 'document'); insert.run('target', 'project', 'Target Space.md', 'document');
  const runtime = createDocumentReferenceMarkdownRuntime(database);
  const identity = { readerId: 'conversation:run', sourceDocumentId: 'source', sourceKey: 'c1:1' };
  return { database, runtime, identity, read: () => runtime.registerRead({ ...identity, content: tagged }), write: (text: string) => runtime.admit({ ...identity, existingContent: tagged, content: parseMarkdownDocument(text) }) };
}

describe('trusted Markdown document reference bindings', () => {
  it('超过1024卡或其他reader的读取不挤掉活动基线，终态清理覆盖同库各实例', () => {
    const f = fixture();
    const other = createDocumentReferenceMarkdownRuntime(f.database);
    try {
      const text = serializeMarkdownDocument(f.read().content);
      other.registerRead({ ...f.identity, content: tagged });
      f.runtime.registerRead({ ...f.identity, readerId: 'another-active-run', content: tagged });
      for (let i = 0; i < 1500; i++) f.runtime.registerRead({ ...f.identity, sourceKey: `card-${i}:1`, content: tagged });
      for (let i = 0; i < 1100; i++) f.runtime.registerRead({ ...f.identity, readerId: `other-${i}`, content: tagged });
      expect(f.write(text).references[0]?.targetDocumentId).toBe('target');
      clearDocumentReferenceMarkdownReader(f.database, f.identity.readerId);
      expect(() => f.write(text)).toThrow('可信读取');
      expect(() => other.admit({ ...f.identity, existingContent: tagged, content: parseMarkdownDocument(text) })).toThrow('可信读取');
      expect(f.runtime.admit({ ...f.identity, readerId: 'another-active-run', existingContent: tagged, content: parseMarkdownDocument(text) }).references[0]?.targetDocumentId).toBe('target');
      other.dispose(); f.runtime.dispose();
      expect(() => f.runtime.admit({ ...f.identity, readerId: 'another-active-run', existingContent: tagged, content: parseMarkdownDocument(text) })).toThrow('可信读取');
    } finally { other.dispose(); f.runtime.dispose(); f.database.close(); }
  });
  it('projects readable workspace paths and restores the original stable reference through the real parser', () => {
    const f = fixture();
    try {
      const read = f.read(); const markdown = serializeMarkdownDocument(read.content); expect(markdown).toContain('workspace:/Target%20Space.md');
      const prepared = f.write(markdown + '\n\nNew paragraph'); expect(prepared.references).toEqual([{ referenceId: 'ref-1', targetDocumentId: 'target', kind: 'inline' }]);
      expect(prepared.bindings[0]).toMatchObject({ referenceId: 'ref-1', targetDocumentId: 'target', path: 'workspace:/Target Space.md' });
      f.database.transaction(() => f.runtime.assertBindings({ sourceDocumentId: 'source', bindings: prepared.bindings }))();
    } finally { f.database.close(); }
  });
  it('rejects old paths after rename or same-path document replacement even if the label is edited', () => {
    const f = fixture();
    try {
      const text = serializeMarkdownDocument(f.read().content); f.database.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run('Renamed.md', 'target');
      f.database.prepare('INSERT INTO workspace_nodes(id, project_id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run('replacement', 'project', 'Target Space.md', 'document');
      expect(() => f.write(text)).toThrow('改名'); expect(() => f.write(text.replace('Target Space.md]', 'Changed label]'))).toThrow('改名');
      // 同一正文版本重读新路径也不能让旧链接重新绑定到 replacement。
      const fresh = serializeMarkdownDocument(f.read().content); expect(() => f.write(text)).toThrow('改名'); expect(f.write(fresh).references[0]?.targetDocumentId).toBe('target');
    } finally { f.database.close(); }
  });
  it('round-trips literal parentheses and percent signs in workspace document names', () => {
    const f = fixture();
    try {
      f.database.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run('Notes (100%).md', 'target');
      const text = serializeMarkdownDocument(f.read().content); expect(text).toContain('Notes%20%28100%25%29.md'); expect(f.write(text).references[0]?.targetDocumentId).toBe('target');
    } finally { f.database.close(); }
  });
  it.each(['50% 方案.md', 'C# 笔记.md', 'Why?.md'])('照抄 locator 写成的链接也能认出原来的引用：%s', name => {
    const f = fixture();
    try {
      f.database.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run(name, 'target');
      f.read();
      const prepared = f.write(`[${name}](<workspace:/${name}>)`);
      expect(prepared.references).toEqual([{ referenceId: 'ref-1', targetDocumentId: 'target', kind: 'inline' }]);
    } finally { f.database.close(); }
  });
  it('keeps Unicode paths readable while restoring legacy fully encoded workspace links', () => {
    const f = fixture();
    try {
      const name = '待定事项（建议） (100%) #1.md';
      f.database.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run(name, 'target');
      const text = serializeMarkdownDocument(f.read().content);
      expect(text).toContain(`[${name}](workspace:/待定事项（建议）%20%28100%25%29%20%231.md)`);
      expect(text).not.toContain('%E5');
      const prepared = f.write(text + '\n\nNew paragraph');
      expect(prepared.references).toEqual([{ referenceId: 'ref-1', targetDocumentId: 'target', kind: 'inline' }]);
      expect(prepared.bindings[0]).toMatchObject({ referenceId: 'ref-1', targetDocumentId: 'target', path: `workspace:/${name}` });
      const legacyPath = `workspace:/${encodeURIComponent(name).replace(/[()]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase())}`;
      expect(legacyPath).toContain('%E5');
      const legacy = f.write(`[${name}](${legacyPath})`);
      expect(legacy.references).toEqual([{ referenceId: 'ref-1', targetDocumentId: 'target', kind: 'inline' }]);
      expect(legacy.bindings[0]).toMatchObject({ referenceId: 'ref-1', targetDocumentId: 'target', path: `workspace:/${name}` });
    } finally { f.database.close(); }
  });
  it('requires a trusted read for replacements containing prior tags and keeps reader scopes independent', () => {
    const f = fixture();
    try {
      expect(() => f.write('[Target Space.md](workspace:/Target%20Space.md)')).toThrow('可信读取'); const text = serializeMarkdownDocument(f.read().content);
      expect(() => f.runtime.admit({ ...f.identity, readerId: 'other-run', existingContent: tagged, content: parseMarkdownDocument(text) })).toThrow('可信读取');
      f.runtime.clearReader(f.identity.readerId); expect(() => f.write(text)).toThrow('可信读取');
    } finally { f.database.close(); }
  });
  it('rejects lossy replacements of invalid atoms and rechecks bindings after asynchronous preparation', () => {
    const f = fixture();
    try {
      const text = serializeMarkdownDocument(f.read().content); const prepared = f.write(text);
      f.database.prepare('UPDATE workspace_nodes SET project_id = ? WHERE id = ?').run('other-project', 'target');
      expect(() => f.runtime.assertBindings({ sourceDocumentId: 'source', bindings: prepared.bindings })).toThrow('改名');
      expect(() => f.write('Replacement before any new read')).toThrow('不能无损替换');
      const unavailable = f.read(); expect(unavailable.unprojectableReferenceIds).toEqual(['ref-1']); expect(JSON.stringify(unavailable.content)).not.toContain('Target Space');
      expect(() => f.write('Replace everything')).toThrow('不能无损替换');
      const appended = f.runtime.admit({ ...f.identity, content: parseMarkdownDocument('Only new paragraph') }); expect(appended.references).toEqual([]);
      expect(() => f.runtime.admit({ ...f.identity, content: parseMarkdownDocument(text) })).toThrow('改名');
    } finally { f.database.close(); }
  });
  it('resolves new links only in the current project and allocates independent IDs when copying a known tag', () => {
    const f = fixture();
    try {
      const text = serializeMarkdownDocument(f.read().content); const copied = f.write(text + ' and ' + text); expect(copied.references).toHaveLength(2); expect(new Set(copied.references.map(reference => reference.referenceId)).size).toBe(2);
      const added = f.runtime.admit({ ...f.identity, sourceKey: 'new', content: parseMarkdownDocument('[Target](workspace:/Target%20Space.md)') }); expect(added.references[0]?.targetDocumentId).toBe('target');
      f.database.prepare('UPDATE workspace_nodes SET project_id = ? WHERE id = ?').run('other-project', 'target'); expect(() => f.runtime.admit({ ...f.identity, sourceKey: 'new', content: parseMarkdownDocument('[Target](workspace:/Target%20Space.md)') })).toThrow('同项目');
    } finally { f.database.close(); }
  });
  it('records the delivered projection without re-reading and hydrates accepted proposals by stored identity', () => {
    const f = fixture();
    try {
      const read = f.runtime.project({ sourceDocumentId: 'source', content: tagged });
      const text = serializeMarkdownDocument(read.content);
      f.database.prepare('UPDATE workspace_nodes SET name = ? WHERE id = ?').run('Renamed.md', 'target');
      f.database.prepare('INSERT INTO workspace_nodes(id, project_id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)').run('replacement', 'project', 'Target Space.md', 'document');
      f.runtime.registerBindings({ ...f.identity, bindings: read.bindings, unprojectableReferenceIds: read.unprojectableReferenceIds });
      expect(() => f.write(text)).toThrow('改名');
      expect(f.runtime.hydrate({ content: parseMarkdownDocument(text), bindings: read.bindings })).toEqual(tagged);
      expect(() => f.runtime.hydrate({ content: parseMarkdownDocument('[Other](workspace:/Target%20Space.md)'), bindings: read.bindings })).toThrow('identity binding');
    } finally { f.database.close(); }
  });

  it('Agent 读写一遍带小节引用的文档：原引用连同小节保住，提案接受后还原同一小节；照抄出的第二处换新编号、只引用整篇', () => {
    const f = fixture();
    const section: JsonValue = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'documentReference', attrs: { documentId: 'target', referenceId: 'ref-1', blockId: 'h-conclusion-compare' } }] }] };
    try {
      const read = f.runtime.registerRead({ ...f.identity, content: section });
      expect(read.bindings[0]).toMatchObject({ referenceId: 'ref-1', blockId: 'h-conclusion-compare' });
      const text = serializeMarkdownDocument(read.content);
      // 对 Agent 仍是普通的项目内链接，小节身份不出现在文字里。
      expect(text).not.toContain('h-conclusion-compare');
      const prepared = f.runtime.admit({ ...f.identity, existingContent: section, content: parseMarkdownDocument(`${text} and ${text}`) });
      expect(prepared.bindings.map(binding => binding.blockId ?? null)).toEqual(['h-conclusion-compare', null]);
      expect(prepared.references.map(reference => reference.referenceId)[0]).toBe('ref-1');
      expect(prepared.references[1]?.referenceId).not.toBe('ref-1');
      expect(JSON.stringify(prepared.content)).toContain('"blockId":"h-conclusion-compare"');
      expect(f.runtime.hydrate({ content: parseMarkdownDocument(text), bindings: prepared.bindings })).toEqual(section);
    } finally { f.database.close(); }
  });

  it('reports malformed authored workspace URI escapes as an actionable reference error', () => {
    const f = fixture();
    try { expect(() => f.runtime.admit({ ...f.identity, content: parseMarkdownDocument('[Bad](workspace:/100%.md)') })).toThrow('workspace 文档链接'); }
    finally { f.database.close(); }
  });

});
