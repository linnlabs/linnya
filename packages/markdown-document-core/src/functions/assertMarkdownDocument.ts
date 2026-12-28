import { isRecord } from '@linnya/foundation';
import type { MarkType, NodeType, Schema, Node as ProseMirrorNode } from '@tiptap/pm/model';

// 只在失败时拼诊断路径。成功打开万段文档时，整次同步校验只需要一个深度栈。
function location(indices: readonly number[], markIndex?: number): string {
  let path = 'doc';
  for (const index of indices) path += `.content[${index}]`;
  return markIndex === undefined ? path : `${path}.marks[${markIndex}]`;
}

function assertKnownAttributes(
  value: unknown,
  type: NodeType | MarkType,
  indices: readonly number[],
  diagnosticOwner: string,
  markIndex?: number,
): void {
  if (value === undefined) return;
  if (!isRecord(value)) {
    throw new Error(`[${diagnosticOwner}] ${location(indices, markIndex)}.attrs 必须是对象`);
  }

  const known = type.spec.attrs;
  for (const name in value) {
    if (Object.prototype.hasOwnProperty.call(value, name)
      && (!known || !Object.prototype.hasOwnProperty.call(known, name))) {
      const owner = markIndex === undefined ? 'node' : 'mark';
      throw new Error(`[${diagnosticOwner}] ${location(indices, markIndex)} 的 ${owner} "${type.name}" 包含未知属性 "${name}"`);
    }
  }
}

function assertMarkJson(
  value: unknown,
  schema: Schema,
  indices: readonly number[],
  markIndex: number,
  diagnosticOwner: string
): void {
  if (!isRecord(value) || typeof value.type !== 'string') {
    throw new Error(`[${diagnosticOwner}] ${location(indices, markIndex)} 必须是带 type 的 mark 对象`);
  }

  const markType = schema.marks[value.type];
  if (!markType) {
    throw new Error(`[${diagnosticOwner}] ${location(indices, markIndex)} 包含未知 mark "${value.type}"`);
  }

  assertKnownAttributes(value.attrs, markType, indices, diagnosticOwner, markIndex);
}

function assertNodeJson(
  value: unknown,
  schema: Schema,
  indices: number[],
  diagnosticOwner: string
): void {
  if (!isRecord(value) || typeof value.type !== 'string') {
    throw new Error(`[${diagnosticOwner}] ${location(indices)} 必须是带 type 的 node 对象`);
  }

  const nodeType = schema.nodes[value.type];
  if (!nodeType) {
    throw new Error(`[${diagnosticOwner}] ${location(indices)} 包含未知 node "${value.type}"`);
  }

  assertKnownAttributes(value.attrs, nodeType, indices, diagnosticOwner);

  if (value.marks !== undefined) {
    if (!Array.isArray(value.marks)) {
      throw new Error(`[${diagnosticOwner}] ${location(indices)}.marks 必须是数组`);
    }
    for (let i = 0; i < value.marks.length; i++) {
      assertMarkJson(value.marks[i], schema, indices, i, diagnosticOwner);
    }
  }

  if (value.content !== undefined) {
    if (!Array.isArray(value.content)) {
      throw new Error(`[${diagnosticOwner}] ${location(indices)}.content 必须是数组`);
    }
    for (let i = 0; i < value.content.length; i++) {
      indices.push(i);
      assertNodeJson(value.content[i], schema, indices, diagnosticOwner);
      indices.pop();
    }
  }

  if (value.type === 'text') {
    if (typeof value.text !== 'string' || value.text.length === 0) {
      throw new Error(`[${diagnosticOwner}] ${location(indices)}.text 必须是非空字符串`);
    }
    if (value.content !== undefined) {
      throw new Error(`[${diagnosticOwner}] 文本节点 ${location(indices)} 不允许包含 content`);
    }
  } else if (value.text !== undefined) {
    throw new Error(`[${diagnosticOwner}] 非文本节点 ${location(indices)} 不允许包含 text`);
  }
}

/**
 * 严格检查 JSON 的 node/mark/attrs，再调用 ProseMirror `check()` 验证内容表达式和 mark 组合。
 * `nodeFromJSON()` 会静默丢弃未知 attrs，单独调用它不构成严格校验。
 */
export function assertMarkdownDocument(
  docJson: unknown,
  schema: Schema,
  diagnosticOwner = 'MarkdownSchema'
): ProseMirrorNode {
  assertNodeJson(docJson, schema, [], diagnosticOwner);
  const documentNode = schema.nodeFromJSON(docJson);
  documentNode.check();
  return documentNode;
}
