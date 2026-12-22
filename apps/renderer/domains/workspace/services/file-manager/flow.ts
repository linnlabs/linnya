/**
 * flow.ts
 *
 * file-manager 的可测试编排函数集合（纯编排，不直接依赖 store / vue）。
 */
import { FileSessionSaveFailedError } from './definitions/fileSession';

/**
 * 保存(view-switch) → deactivate → action 的严格顺序编排。
 *
 * 中文说明（核心不变量）：
 * - view-switch 必须先保存，再关闭会话（释放引擎/订阅），最后才执行真正的跳转动作；
 * - 若保存失败且要求强一致，则必须中止后续步骤，避免“保存失败但仍切走导致内容丢失/NO_ENGINE”；
 * - 轮到执行前已被后一次导航接管的任务不再保存：用户可能已回到这份文档继续编辑；
 * - 保存期间用户也可能改去别处，关闭前由调用方确认是否仍要离开，不离开就保留会话。
 */
export async function runSaveDeactivateThen(params: {
    save: () => Promise<boolean>;
    deactivate: () => Promise<void>;
    action: () => void | Promise<void>;
    /** 排队期间已作废的离开，不保存也不关闭。正在进行的保存不受影响。 */
    signal?: AbortSignal;
    /** 保存成功、关闭会话之前调用；返回 false 时保留会话，也不执行 action。 */
    confirmLeave?: () => boolean;
    /** 默认 true：保存失败就抛错并中止 */
    throwOnSaveFailure?: boolean;
}): Promise<void> {
    if (params.signal?.aborted) return;
    const throwOnSaveFailure = params.throwOnSaveFailure !== false;
    const ok = await params.save();
    if (!ok && throwOnSaveFailure) {
        throw new FileSessionSaveFailedError();
    }
    if (params.confirmLeave && !params.confirmLeave()) return;
    await params.deactivate();
    await params.action();
}

