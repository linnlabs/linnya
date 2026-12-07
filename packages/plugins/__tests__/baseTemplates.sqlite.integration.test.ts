import { setTimeout as nextTurn } from 'node:timers/promises';
import { it, expect, onTestFinished } from 'vitest';
import { baseWorkspace } from './fixtures/baseProject';
import {
  listWorkspaceDocumentIds,
  readWorkspaceDocumentIdentity,
} from '@plugin/backend/workspaceDocumentProjection';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { createSemanticRecordPort } from '@plugin/backend/semanticRecords';
import { projectManagement } from '../base/src/backend/features/projectManagement/overview';
import { initializeTemplate } from '../base/src/backend/features/projectTemplates/initialize';
it.each(['novel', 'research'] as const)(
  'initializes %s with independent tables, working task roles and views',
  async key => {
    const p = await baseWorkspace();
    onTestFinished(async () => {
      await nextTurn(0);
      p.close();
    });
    initializeTemplate(p.db, p.projectId, key);
    const result = projectManagement(
      p.db,
      p.projectId,
      createSemanticRecordPort(p.db, p.projectId)
    );
    expect(result.tasks).toMatchObject([{ category: 'todo', table: '任务.base' }]);
    for (const t of result.tables.filter(t => t.total))
      expect(readLayout(p.db, t.id).views.length).toBeGreaterThan(0);
    expect(
      result.tables.filter(t => t.total).every(t => t.creator === `base.template.${key}`)
    ).toBe(true);
    expect(result.tables.filter(t => t.total)).toHaveLength(key === 'novel' ? 5 : 6);
  }
);
it('rolls back all earlier template documents when a later table name is already used', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(async () => {
    await nextTurn(0);
    p.close();
  });
  p.context.workspaceService.renameNode(p.tableId, '章节.base');
  const names = () =>
    listWorkspaceDocumentIds(p.db, { projectId: p.projectId, nodeType: 'base' }).map(
      id => readWorkspaceDocumentIdentity(p.db, id)?.name
    );
  const before = names();
  expect(() => initializeTemplate(p.db, p.projectId, 'novel')).toThrow('章节');
  expect(names()).toEqual(before);
});
