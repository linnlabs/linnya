import { isObjectLike } from '@linnya/foundation'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { Mapping, type Mappable, type Step } from '@tiptap/pm/transform'

/** 写作期间按发生顺序记录的一条文档变更步骤。 */
export interface RecordedWriteStep {
  readonly step: Step
  readonly invert: Step
  /** 是否是在 processQueue 同步执行窗口内（含插件追加事务）产生的写入步骤。 */
  readonly isWriting: boolean
}

export interface StreamRevertOptions {
  /**
   * 记录的步骤与撤销栈末尾一一对齐时，为撤回事务打上 rebased 计数，
   * 让 prosemirror-history 丢弃作废的 AI 写入步骤并把保留的用户步骤重算到新位置。
   */
  readonly rebaseHistory?: boolean
}

export interface StreamRevertPlan {
  /** 需要派发的撤回事务；若尚未产生任何 AI 写入步骤则为 null。 */
  readonly transaction: Transaction | null
  /** 仅包含保留下来的用户步骤的位置映射，用于把写作开始时的流式状态位置映射到撤回后的文档。 */
  readonly userStepsMapping: Mappable
}

interface MirrorableMapping {
  setMirror(from: number, to: number): void
}

function isMirrorableMapping(mapping: unknown): mapping is MirrorableMapping {
  return (
    isObjectLike(mapping)
    && 'setMirror' in mapping
    && typeof mapping.setMirror === 'function'
  )
}

/**
 * 构造模型重试撤回正文的事务，保留写作期间用户在别处做的手工修改。
 *
 * 做法同 prosemirror-collab 的 rebaseSteps：
 * 1) 先按逆序撤掉全部记录的步骤，回到本次写作尝试开始时的文档；
 * 2) 再把非写作（用户）步骤逐个通过累计 Mapping 映射并重新应用，为每条成功重放的步骤设置 mirror，
 *    使选区光标留在用户原本打字的位置；映射不到或应用失败的（用户改的正是被撤回的 AI 文字）丢弃；
 * 3) 撤回事务本身不进撤销记录（addToHistory: false），用户此前的修改仍可正常撤销与重做。
 */
export function buildStreamRevertTransaction(
  state: EditorState,
  recorded: readonly RecordedWriteStep[],
  options: StreamRevertOptions = {},
): StreamRevertPlan {
  if (recorded.length === 0) {
    return { transaction: null, userStepsMapping: new Mapping() }
  }

  if (!recorded.some(entry => entry.isWriting)) {
    const userStepsMapping = new Mapping()
    for (const entry of recorded) {
      userStepsMapping.appendMap(entry.step.getMap())
    }
    return { transaction: null, userStepsMapping }
  }

  const tr = state.tr
  for (let i = recorded.length - 1; i >= 0; i -= 1) {
    tr.step(recorded[i].invert)
  }

  let mapFrom = recorded.length
  for (let i = 0; i < recorded.length; i += 1) {
    const entry = recorded[i]
    const sliceFrom = mapFrom
    mapFrom -= 1
    if (entry.isWriting) continue
    const mapped = entry.step.map(tr.mapping.slice(sliceFrom))
    if (mapped && !tr.maybeStep(mapped).failed && isMirrorableMapping(tr.mapping)) {
      // prosemirror-transform 运行时始终实现 setMirror（1.10 的 .d.ts 标为 @internal），
      // 经守卫收窄后设置镜像，保证选区和历史映射能跨过“撤回再重放”的同一用户步骤。
      tr.mapping.setMirror(mapFrom, tr.steps.length - 1)
    }
  }

  tr.setMeta('addToHistory', false)
  if (options.rebaseHistory) {
    tr.setMeta('rebased', recorded.length)
  }

  return {
    transaction: tr,
    // 前 recorded.length 步是全部逆步骤，其后是所有成功重放的用户步骤。
    userStepsMapping: tr.mapping.slice(recorded.length),
  }
}
