import { OPENING_NOTIFICATION_METADATA_KEY, type ConversationNextRequest } from '@app/schemas';
import type { events, runContext } from '@linnlabs/linnkit/runtime-kernel';
import {
  toSerializableJsonRecord,
  toSerializableJsonValue,
  type RuntimeEvent,
  type RuntimeEventId,
  type SerializableJsonRecord,
} from '@linnlabs/linnkit/contracts';
import { markToolOutputCancelledByRun } from './functions/markToolOutputCancelledByRun';
import { withRuntimeEventMetadata } from './functions/withRuntimeEventMetadata';

function buildBaseMappingMetadata(
  options: ConversationNextRequest['options']
): SerializableJsonRecord | undefined {
  const metadata: SerializableJsonRecord = {};
  if (options?.activity) {
    const activity = toSerializableJsonRecord(options.activity);
    if (activity) {
      metadata.activity = activity;
    }
  }
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

function serializeRunContextTags(
  tags: runContext.RunContext['tags'],
): SerializableJsonRecord {
  const serialized = toSerializableJsonRecord(tags);
  return serialized ?? {};
}

export interface RunLifecycleCoordinatorOptions {
  conversationId: string;
  turnId: string;
  executionId: string;
  options: ConversationNextRequest['options'];
  /** 当前 execution 对应的正式用户消息；只用于绑定产品 read model，不参与 routing。 */
  userMessageId?: RuntimeEventId;
  /** 这次运行没有用户消息、由系统提醒叫醒时，开启它的那条提醒。与 userMessageId 只会有一个。 */
  openingNotificationId?: RuntimeEventId;
  /** 本次运行的停止信号；用来区分工具是真的失败，还是随运行一起被取消。 */
  signal: AbortSignal;
}

/**
 * 中文备注：
 * - 这个协调器负责收口 runner 主流程里的 execution-scoped 非路由元数据；
 * - 目标不是增加抽象层，而是把非路由 metadata、正式 run identity 与 hook 调用统一放到一个地方；
 * - 它不拥有 routing identity，也不提供业务扩展 hook。
 */
export class RunLifecycleCoordinator {
  private readonly mappingContext: events.EventMappingContext;

  constructor(private readonly options: RunLifecycleCoordinatorOptions) {
    this.mappingContext = {
      conversationId: options.conversationId,
      turnId: options.turnId,
      metadata: buildBaseMappingMetadata(options.options),
    };
  }

  getMappingContext(): events.EventMappingContext {
    return this.mappingContext;
  }

  enrichRuntimeEvent(event: RuntimeEvent): RuntimeEvent {
    const isNotice = event.type === 'llm_retry' || event.type === 'error'
      || (event.type === 'subrun_trace' && (event.kind === 'llm_retry' || event.kind === 'error'));
    // 只为通知保存本次 Host execution 的展示归属。不能在重载时用当前 run 覆盖旧事实。
    const enriched = withRuntimeEventMetadata(markToolOutputCancelledByRun(event, this.options.signal), {
      ...this.mappingContext.metadata,
      ...(isNotice ? { notice_execution_id: this.options.executionId } : {}),
      ...this.openingNotificationMetadata(event),
    });
    if (enriched.type !== 'context_usage_snapshot' || !this.options.userMessageId) {
      return enriched;
    }
    return {
      ...enriched,
      user_message_id: this.options.userMessageId,
    };
  }

  /** 提醒、用量快照和结算带同一个绑定，界面才知道结果该写在哪一条消息上。 */
  private openingNotificationMetadata(event: RuntimeEvent): SerializableJsonRecord {
    const id = this.options.openingNotificationId;
    const bound = event.type === 'context_usage_snapshot' || event.type === 'run_execution_metrics'
      || (event.type === 'context_injection' && event.id === id);
    return id && bound ? { [OPENING_NOTIFICATION_METADATA_KEY]: id } : {};
  }

  configureRunContext(finalRunContext: runContext.RunContext): SerializableJsonRecord | undefined {
    this.mappingContext.metadata = {
      ...(this.mappingContext.metadata ?? {}),
      runtime_trace: toSerializableJsonValue({
        traceId: finalRunContext.traceId,
        rootRunId: finalRunContext.rootRunId,
        tags: serializeRunContextTags(finalRunContext.tags),
      }) ?? {},
    };
    return this.mappingContext.metadata;
  }
}
