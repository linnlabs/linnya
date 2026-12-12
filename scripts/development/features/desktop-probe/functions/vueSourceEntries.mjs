import { createHash } from 'node:crypto';
import { relative } from 'node:path';
import { parse } from '@vue/compiler-sfc';

export const sourceMarkerPrefix = 'data-linnya-probe-source-';
export const menuOptionMarker = 'data-linnya-probe-menu-option';
const optionListFile = 'packages/renderer-ui/src/features/select-menu/ui/CustomSelectOptionList.vue';

// Vue 的模板 AST 用相同的节点结构供 SFC 解析和模板编译。位置来自原始 SFC，包含 script 与 template 标签。
const ELEMENT = 1;
const ATTRIBUTE = 6;
const DIRECTIVE = 7;
const SIMPLE_EXPRESSION = 4;
const NATIVE = 0;
const COMPONENT = 1;
const TEXT = 2;

function readVueSourceEntry(node, file, path) {
  const bindings = node.props.filter(prop => prop.type === DIRECTIVE && (prop.name === 'on' || prop.name === 'model'));
  if (bindings.length === 0) return null;

  const { line, column, offset } = node.loc.start;
  const signature = [...new Set(bindings.map(({ name, arg }) =>
    `${name}:${arg ? (arg.isStatic ? arg.content : '*') : (name === 'model' ? 'default' : '*')}`))].sort().join(',');
  return {
    id: `${file}#${path}@${signature}`,
    file,
    line,
    column,
    offset,
    tag: node.tag,
    // slot 与结构性 template 有源码位置，但自身没有可挂标记的 DOM。
    canMark: node.tagType === NATIVE || node.tagType === COMPONENT,
    bindings: bindings.map(({ name, arg, modifiers, loc }) => ({
      directive: name,
      argument: arg?.content ?? null,
      dynamic: arg ? !arg.isStatic : name === 'on',
      modifiers: modifiers.map(modifier => modifier.content),
      line: loc.start.line,
      column: loc.start.column,
    })),
  };
}

export function listVueSourceEntries(ast, file) {
  const entries = [];
  function visit(children, parent) {
    const tagCounts = new Map();
    for (const node of children) {
      if (node.type !== ELEMENT) continue;
      const index = (tagCounts.get(node.tag) ?? 0) + 1;
      tagCounts.set(node.tag, index);
      const path = `${parent}/${node.tag}[${index}]`;
      const entry = readVueSourceEntry(node, file, path);
      if (entry) entries.push(entry);
      visit(node.children, path);
    }
  }
  if (ast) visit(ast.children, '');
  return entries;
}

export function createVueSourceMarkerTransform(root) {
  const sourceEntries = new WeakMap();
  return (node, context) => {
    if (node.type !== ELEMENT) return;
    const file = relative(root, context.filename).replaceAll('\\', '/');
    let entries = sourceEntries.get(context.root);
    if (!entries) {
      // 编译 AST 已经把 v-for/v-if 改写成结构节点。用独立解析的原模板树定路径，偏移仅用于在同次编译中配对。
      const { descriptor } = parse(context.root.source, { filename: `${context.filename}?probe-source-ledger` });
      entries = new Map(listVueSourceEntries(descriptor.template?.ast, file).map(entry => [entry.offset, entry]));
      sourceEntries.set(context.root, entries);
    }
    const entry = entries.get(node.loc.start.offset);
    if (!entry?.canMark) return;

    if (file === optionListFile && node.props.some(prop => prop.type === ATTRIBUTE &&
      prop.name === 'class' && prop.value?.content === 'select-option')) {
      // 模板中的同一按钮渲染多个模型项。保留模型值，运行时账本再折叠动态项目 ID。
      node.props.push({
        type: DIRECTIVE, name: 'bind', modifiers: [], loc: node.loc,
        arg: { type: SIMPLE_EXPRESSION, content: menuOptionMarker, isStatic: true, constType: 3, loc: node.loc },
        exp: {
          type: SIMPLE_EXPRESSION, content: 'option.value ?? option.label ?? option.text',
          isStatic: false, constType: 0, loc: node.loc,
        },
      });
    }
    // 组件使用处和根元素内部可以各有一个入口。分配独立属性名，避免两处标记互相覆盖。
    const suffix = createHash('sha256').update(entry.id).digest('hex').slice(0, 16);
    const name = sourceMarkerPrefix + suffix;
    if (node.tagType === COMPONENT) {
      // 调用点标记不进入 $attrs。多根组件否则会产生警告，有的组件还会根据 $attrs 改变渲染。
      const expression = `vnode => { if (vnode.el?.nodeType === 1) vnode.el.setAttribute(${JSON.stringify(name)}, ${JSON.stringify(entry.id)}) }`;
      for (const hook of ['vue:mounted', 'vue:updated']) {
        node.props.push({
          type: DIRECTIVE, name: 'on', modifiers: [], loc: node.loc,
          arg: { type: SIMPLE_EXPRESSION, content: hook, isStatic: true, constType: 3, loc: node.loc },
          exp: { type: SIMPLE_EXPRESSION, content: expression, isStatic: false, constType: 0, loc: node.loc },
        });
      }
      return;
    }
    node.props.push({
      type: ATTRIBUTE, name, nameLoc: node.loc, loc: node.loc,
      value: { type: TEXT, content: entry.id, loc: node.loc },
    });
  };
}
