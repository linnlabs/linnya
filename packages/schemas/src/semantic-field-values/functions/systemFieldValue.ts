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

/**
 * 执行者写成执行者字段的值。程序写入记发起它的人：界面发起的批量任务没有 Agent，插件后台也没有，
 * 都算本机用户。外部入口分不出是谁，只记“外部”。
 */
function editorValue(by: SemanticRecordStamp['by']): SemanticValue {
  if (by.kind === 'external') return { kind: 'actor', actor: { kind: 'external' } };
  const agent = by.kind === 'run' || by.kind === 'subrun' ? (by.agentId ?? by.rootAgentId) : null;
  return {
    kind: 'actor',
    actor: agent ? { kind: 'agent', id: agent } : { kind: 'user', id: 'local' },
  };
}

export function stampValue(kind: SemanticStampKind, stamp: SemanticRecordStamp): SemanticValue {
  return kind === 'modified_by' ? editorValue(stamp.by) : new Date(stamp.at).toISOString();
}
