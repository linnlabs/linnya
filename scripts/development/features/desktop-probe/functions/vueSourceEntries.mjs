import { createHash } from 'node:crypto';
import { relative } from 'node:path';

export const sourceMarkerPrefix = 'data-linnya-probe-source-';

// Vue 的模板 AST 用相同的节点结构供 SFC 解析和模板编译。位置来自原始 SFC，包含 script 与 template 标签。
const ELEMENT = 1;
const ATTRIBUTE = 6;
const DIRECTIVE = 7;
const SIMPLE_EXPRESSION = 4;
const NATIVE = 0;
const COMPONENT = 1;
const TEXT = 2;

export function readVueSourceEntry(node, file) {
  if (node.type !== ELEMENT) return null;
  const bindings = node.props.filter(prop => prop.type === DIRECTIVE && (prop.name === 'on' || prop.name === 'model'));
  if (bindings.length === 0) return null;

  const { line, column } = node.loc.start;
  return {
    id: `${file}:${line}:${column}`,
    file,
    line,
    column,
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
  function visit(node) {
    const entry = readVueSourceEntry(node, file);
    if (entry) entries.push(entry);
    if (Array.isArray(node.children)) node.children.forEach(visit);
  }
  visit(ast);
  return entries;
}

export function createVueSourceMarkerTransform(root) {
  return (node, context) => {
    if (node.type !== ELEMENT) return;
    const file = relative(root, context.filename).replaceAll('\\', '/');
    const entry = readVueSourceEntry(node, file);
    if (!entry?.canMark) return;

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
