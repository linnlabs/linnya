// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import { createPinia, setActivePinia } from 'pinia';
import { computed, effectScope, ref, type EffectScope } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNotificationStore } from '@/app/notification';
import { findTableIdentityByRootBlockId } from '../../../blocks/TableBlock/position/tableIdentity';
import { selectTableAxis } from '../../../blocks/TableBlock/structure/tableStructureCommands';
import { useTableAiInteraction } from '../../../blocks/TableBlock/ui/composables/useTableAiInteraction';
import { getAllExtensions } from '../../../core/extensionRegistry';
import { buildTableFillRowPlans, tableFillWritePort, tableFillWriteSessions } from '../../table-fill-write';
import { deactivateTableAiMode, useTableAiModeStore } from '../index';

const TABLE_ID = 'tasks';
const TASKS = [['任务', '状态'], ['登录', '完成'], ['支付', '进行中']];

/** 首行为表头的表格，后面跟一段正文。 */
function documentWithTable(rows: readonly (readonly string[])[]) {
  const text = (value: string) => (value ? [{ type: 'text', text: value }] : []);
  return {
    type: 'doc',
    content: [
      { type: 'rootBlock', attrs: { id: TABLE_ID }, content: [{ type: 'table', content: rows.map((row, index) => ({
        type: 'tableRow',
        content: row.map(value => ({
          type: index === 0 ? 'tableHeader' : 'tableCell',
          content: [{ type: 'tableCellContentBlock', content: text(value) }],
        })),
      })) }] },
      { type: 'rootBlock', attrs: { id: 'after' }, content: [{ type: 'baseBlock', content: text('后文') }] },
    ],
  };
}

/** 模型逐行返回，间隔通常超过编辑器自动合并撤销的时间窗。 */
const waitAWhile = () => { vi.setSystemTime(Date.now() + 5_000); };
const editors: Editor[] = [];
const scopes: EffectScope[] = [];
beforeEach(() => {
  setActivePinia(createPinia());
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  scopes.splice(0).forEach(scope => scope.stop());
  editors.splice(0).forEach(editor => editor.destroy());
});

function setup() {
  const editor = new Editor({
    content: documentWithTable(TASKS),
    extensions: getAllExtensions({ layoutManagerInstance: ref(null), findReplaceStore: null }),
  });
  editors.push(editor);
  const scope = effectScope();
  scopes.push(scope);
  const interaction = scope.run(() => useTableAiInteraction({
    mergedEditorProps: computed(() => ({ editor })),
    hideToolbar: () => {},
  }));
  if (!interaction) throw new Error('表格 AI 入口未创建');
  const store = useTableAiModeStore();

  const table = () => {
    const found = findTableIdentityByRootBlockId(editor.state.doc, TABLE_ID);
    if (!found) throw new Error('表格不存在');
    return found;
  };
  const rows = (): string[][] => {
    const result: string[][] = [];
    table().node.forEach(row => {
      const cells: string[] = [];
      row.forEach(cell => cells.push(cell.textContent));
      result.push(cells);
    });
    return result;
  };
  const selectCells = (from: [row: number, column: number], to: [row: number, column: number]) => {
    const { node, pos } = table();
    const map = TableMap.get(node);
    const at = ([row, column]: [number, number]) => (
      editor.state.doc.resolve(pos + 1 + map.positionAt(row, column, node))
    );
    editor.view.dispatch(editor.state.tr.setSelection(new CellSelection(at(from), at(to))));
  };
  const selectColumn = (index: number) => {
    const tr = selectTableAxis(editor.state, table().pos, 'column', index);
    if (!tr) throw new Error('列不存在');
    editor.view.dispatch(tr);
  };
  let sessions = 0;
  /** 与正式流程一致：先建行计划，再按顺序写入模型给出的前几行。 */
  const fill = async (answers: string[]) => {
    const session = store.session;
    if (!session?.context.outputRect) throw new Error('未进入表格 AI 模式');
    const plan = buildTableFillRowPlans({
      editor,
      table: { initialPos: session.table.lastKnownPos, rootBlockId: TABLE_ID },
      outputRect: session.context.outputRect,
      activeInputRefs: session.context.columnRefs.flatMap(ref => (
        ref.rect ? [{ refKey: ref.range, label: ref.range, rect: { ...ref.rect } }] : []
      )),
      promptTemplate: session.context.columnRefs.map(ref => `{{${ref.range}}}`).join(' '),
    });
    sessions += 1;
    const sessionId = `fill-${sessions}`;
    tableFillWriteSessions.beginSession({
      sessionId,
      editor,
      table: plan.table,
      units: plan.rows.map(row => ({ unitId: `row-${row.rowIndex}`, ...row })),
    });
    for (const [index, content] of answers.entries()) {
      const row = plan.rows[index];
      if (!row) throw new Error('回答比待填的行多');
      await tableFillWritePort.enqueueWrite({ sessionId, unitId: `row-${row.rowIndex}`, content, mode: 'replace' });
      waitAWhile();
    }
    await tableFillWritePort.endSession(sessionId);
    return plan.rows.map(row => ({ rowIndex: row.rowIndex, prompt: row.prompt }));
  };
  const typeInParagraph = (text: string) => {
    waitAWhile();
    editor.view.dispatch(editor.state.tr.insertText(text, editor.state.doc.content.size - 3));
  };
  return {
    editor, store, rows, selectCells, selectColumn, fill, typeInParagraph,
    openFill: () => interaction.handleAIAction('aiFill'),
    exit: () => deactivateTableAiMode({ editor }),
  };
}

describe('表格 AI 填写不碰表头行', () => {
  it.each([
    ['列菜单选中整列', [0, 0], [2, 0], ['"登录"', '"支付"']],
    ['选中整表', [0, 0], [2, 1], ['"登录" "完成"', '"支付" "进行中"']],
    ['从表头拖到第一行数据', [0, 0], [1, 0], ['"登录"']],
    ['只选数据单元格', [2, 0], [2, 0], ['"支付"']],
  ] as const)('%s：只填数据行，表头文字也不作为数据发给模型', async (_name, from, to, prompts) => {
    const h = setup();
    h.selectCells([...from], [...to]);
    await h.openFill();
    const header = h.rows()[0];
    const planned = await h.fill(prompts.map((_, index) => `结果${index + 1}`));
    expect(planned.map(row => row.prompt)).toEqual(prompts);
    expect(h.rows()[0]).toEqual(header);
    const outputColumn = h.store.session?.context.outputRect?.left ?? -1;
    expect(planned.map(row => h.rows()[row.rowIndex]?.[outputColumn])).toEqual(prompts.map((_, index) => `结果${index + 1}`));
  });

  it('表头单元格向下合并时，被它覆盖的行也不填，合并的表头文字不变', async () => {
    const h = setup();
    h.selectCells([0, 1], [1, 1]);
    h.editor.chain().mergeCells().run();
    const header = h.rows()[0];
    h.selectColumn(0);
    await h.openFill();
    expect((await h.fill(['结果'])).map(row => row.rowIndex)).toEqual([2]);
    expect(h.rows()[0]).toEqual(header);
  });

  it('没有表头行的表格照旧从第一行填起', async () => {
    const h = setup();
    h.selectCells([0, 0], [0, 0]);
    h.editor.chain().toggleHeaderRow().run();
    h.selectColumn(0);
    await h.openFill();
    expect((await h.fill(['甲', '乙', '丙'])).map(row => row.rowIndex)).toEqual([0, 1, 2]);
  });

  it('只选中表头时不进入填写，也不加列，提示重新选择', async () => {
    const h = setup();
    h.selectCells([0, 0], [0, 1]);
    const before = h.editor.state.doc;
    await h.openFill();
    expect(h.store.isActive).toBe(false);
    expect(h.editor.state.doc).toBe(before);
    expect(useNotificationStore().visible.map(item => item.message)).toEqual(['请先选择表格中的单元格区域']);
  });
});
