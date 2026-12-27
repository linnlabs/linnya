import {
  SEMANTIC_GENERATED_STORAGE,
  SemanticLayerError,
  type SemanticCreator,
  type SemanticGeneratedKind,
  type SemanticValue,
  type SemanticValueType,
} from '../definitions/semanticFieldValue';

/** 水位式的编号要逐行分配；其余系统列只取决于写入时刻和执行者。 */
export type SemanticStampKind = Exclude<SemanticGeneratedKind, 'sequence'>;
export interface SemanticRecordStamp {
  readonly at: number;
  readonly by: Pick<SemanticCreator, 'kind' | 'agentId' | 'rootAgentId'>;
}

/** 系统列属于某个记录容器，只能建在容器的专属标签上，且存储与种类对应。 */
export function validateGeneratedField(
  generated: SemanticGeneratedKind | undefined,
  valueType: SemanticValueType,
  ownedByContainer: boolean
): void {
  if (!generated) return;
  if (!ownedByContainer || SEMANTIC_GENERATED_STORAGE[generated] !== valueType)
    throw new SemanticLayerError(
      'invalid_definition',
      `系统列需要容器的专属标签，存储类型为 ${SEMANTIC_GENERATED_STORAGE[generated]}`
    );
}

// 执行者和发起者分开。自动化即使由 Agent 触发，也只显示实际写入者。
function editorValue(by: SemanticRecordStamp['by']): SemanticValue {
  if (by.kind === 'external' || by.kind === 'automation' || by.kind === 'plugin') {
    return { kind: 'actor', actor: { kind: by.kind } };
  }
  const agent = by.kind === 'run' || by.kind === 'subrun' ? (by.agentId ?? by.rootAgentId) : null;
  return {
    kind: 'actor',
    actor: agent ? { kind: 'agent', id: agent } : { kind: 'user', id: 'local' },
  };
}

export function stampValue(kind: SemanticStampKind, stamp: SemanticRecordStamp): SemanticValue {
  return kind === 'modified_by' ? editorValue(stamp.by) : new Date(stamp.at).toISOString();
}
