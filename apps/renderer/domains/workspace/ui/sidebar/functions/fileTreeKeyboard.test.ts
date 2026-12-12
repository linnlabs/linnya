import { describe, expect, it } from 'vitest';
import type { FileTreeKeyInput, FileTreeKeyboardNode } from '../definitions/fileTreeKeyboard';
import { resolveFileTreeKeyAction, resolveFileTreeRovingNodeId } from './fileTreeKeyboard';

// 两级目录加同级文档，按界面从上到下的可见顺序：
// 资料/（展开）
//   访谈/（收起）
//   行业报告.md
// 空目录/（展开，无子项）
// 计划.md
const visible: readonly FileTreeKeyboardNode[] = [
  { id: 'materials', parentId: null, isFolder: true, isExpanded: true },
  { id: 'interviews', parentId: 'materials', isFolder: true, isExpanded: false },
  { id: 'report', parentId: 'materials', isFolder: false, isExpanded: false },
  { id: 'empty', parentId: null, isFolder: true, isExpanded: true },
  { id: 'plan', parentId: null, isFolder: false, isExpanded: false },
];

function key(name: string, modifiers: Partial<FileTreeKeyInput> = {}): FileTreeKeyInput {
  return { key: name, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...modifiers };
}

describe('文件树键盘操作', () => {
  it('上下键按可见顺序逐项移动，到头不循环；Home/End 跳到首尾', () => {
    expect(resolveFileTreeKeyAction('materials', key('ArrowDown'), visible)).toEqual({ kind: 'focus', nodeId: 'interviews' });
    expect(resolveFileTreeKeyAction('report', key('ArrowDown'), visible)).toEqual({ kind: 'focus', nodeId: 'empty' });
    expect(resolveFileTreeKeyAction('report', key('ArrowUp'), visible)).toEqual({ kind: 'focus', nodeId: 'interviews' });
    expect(resolveFileTreeKeyAction('plan', key('ArrowDown'), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('materials', key('ArrowUp'), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('report', key('Home'), visible)).toEqual({ kind: 'focus', nodeId: 'materials' });
    expect(resolveFileTreeKeyAction('report', key('End'), visible)).toEqual({ kind: 'focus', nodeId: 'plan' });
  });

  it('右键展开收起的目录，再按进到第一个子项；文件和展开的空目录不动', () => {
    expect(resolveFileTreeKeyAction('interviews', key('ArrowRight'), visible)).toEqual({ kind: 'toggle-expanded', nodeId: 'interviews' });
    expect(resolveFileTreeKeyAction('materials', key('ArrowRight'), visible)).toEqual({ kind: 'focus', nodeId: 'interviews' });
    expect(resolveFileTreeKeyAction('empty', key('ArrowRight'), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('report', key('ArrowRight'), visible)).toBeNull();
  });

  it('左键收起展开的目录，其余回到父目录，顶层不动', () => {
    expect(resolveFileTreeKeyAction('materials', key('ArrowLeft'), visible)).toEqual({ kind: 'toggle-expanded', nodeId: 'materials' });
    expect(resolveFileTreeKeyAction('report', key('ArrowLeft'), visible)).toEqual({ kind: 'focus', nodeId: 'materials' });
    expect(resolveFileTreeKeyAction('interviews', key('ArrowLeft'), visible)).toEqual({ kind: 'focus', nodeId: 'materials' });
    expect(resolveFileTreeKeyAction('plan', key('ArrowLeft'), visible)).toBeNull();
  });

  it('Enter 等同单击；Shift+F10 与菜单键打开更多菜单', () => {
    expect(resolveFileTreeKeyAction('plan', key('Enter'), visible)).toEqual({ kind: 'activate', nodeId: 'plan' });
    expect(resolveFileTreeKeyAction('plan', key('F10', { shiftKey: true }), visible)).toEqual({ kind: 'open-menu', nodeId: 'plan' });
    expect(resolveFileTreeKeyAction('plan', key('ContextMenu'), visible)).toEqual({ kind: 'open-menu', nodeId: 'plan' });
  });

  it('F2 进入这一行的改名；带修饰键的 F2 不处理', () => {
    expect(resolveFileTreeKeyAction('plan', key('F2'), visible)).toEqual({ kind: 'rename', nodeId: 'plan' });
    expect(resolveFileTreeKeyAction('materials', key('F2'), visible)).toEqual({ kind: 'rename', nodeId: 'materials' });
    expect(resolveFileTreeKeyAction('plan', key('F2', { shiftKey: true }), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('plan', key('F2', { metaKey: true }), visible)).toBeNull();
  });

  it('不做首字母跳转和键盘删除：字母键、Delete、Backspace 都不归树处理', () => {
    expect(resolveFileTreeKeyAction('materials', key('p'), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('plan', key('Delete'), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('plan', key('Backspace'), visible)).toBeNull();
  });

  it('带 Cmd/Ctrl/Alt 的组合键和 Shift 加方向键不归树处理', () => {
    expect(resolveFileTreeKeyAction('report', key('ArrowDown', { metaKey: true }), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('report', key('Enter', { ctrlKey: true }), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('report', key('ArrowDown', { shiftKey: true }), visible)).toBeNull();
    expect(resolveFileTreeKeyAction('report', key('F10'), visible)).toBeNull();
  });

  it('Tab 停靠点：上次停留的节点仍可见就用它，被折叠或过滤掉时退到选中的文件，再退到第一项', () => {
    expect(resolveFileTreeRovingNodeId(visible, 'report', new Set(['plan']))).toBe('report');
    expect(resolveFileTreeRovingNodeId(visible, 'hidden-child', new Set(['plan']))).toBe('plan');
    expect(resolveFileTreeRovingNodeId(visible, null, new Set())).toBe('materials');
    expect(resolveFileTreeRovingNodeId([], null, new Set())).toBeNull();
  });
});
