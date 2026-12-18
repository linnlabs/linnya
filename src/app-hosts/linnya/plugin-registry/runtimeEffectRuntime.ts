import { withActionActor } from 'src/domains/action-ledger';
import { PluginOperationError } from 'src/features/plugins/install/definitions/pluginOperationError';
import type { PluginId } from '@app/schemas';
import type { BackendPluginRuntimeDeactivationReason } from '@plugin/backend/pluginContribution';
import { pluginDiagnostics } from './diagnostics';
import type { BackendPluginRuntimeEffectRegistration } from './registry';

interface ActiveRuntimeEffect {
  readonly pluginId: PluginId;
  readonly effectId: string;
  readonly effect: BackendPluginRuntimeEffectRegistration['effect'];
  deactivationReason?: BackendPluginRuntimeDeactivationReason;
}

const activeEffects = new Map<string, ActiveRuntimeEffect>();

export function assertBackendPluginCanDeactivate(pluginId: string): void {
  for (const active of activeEffects.values()) {
    if (active.pluginId !== pluginId) continue;
    if (active.effect.getDeactivationBlocker?.() === 'active-tool') {
      throw new PluginOperationError('active-tool', 'Plugin has an active tool call', { pluginId });
    }
  }
}

/** enabled 改变的同一同步栈封闭发布，后续 CLI 仍可用原资源完成取消与持久化。 */
export function beginBackendPluginDeactivation(pluginId: string): void {
  for (const active of activeEffects.values())
    if (active.pluginId === pluginId) beginEffectDeactivation(active, 'plugin-deactivation');
}

export function beginStaleBackendPluginRuntimeEffects(
  registrations: readonly BackendPluginRuntimeEffectRegistration[]
): void {
  beginStaleEffects(buildDesiredEffectMap(registrations), 'plugin-deactivation');
}

export function hasActiveBackendPluginWork(): boolean {
  return [...activeEffects.values()].some(active => active.effect.hasActiveWork?.() === true);
}

/** 退出先禁止接单和发布，正在收尾的 CLI 仍可使用原实例的资源。 */
export function beginBackendPluginRuntimeShutdown(): void {
  beginStaleEffects(new Map(), 'host-shutdown');
}

/** 命令、沙箱和插件 CLI 结束后才可释放。 */
export async function stopBackendPluginRuntimeEffects(): Promise<void> {
  await deactivateStaleRuntimeEffects(new Map(), 'host-shutdown');
}

export async function syncBackendPluginRuntimeEffects(
  registrations: readonly BackendPluginRuntimeEffectRegistration[]
): Promise<void> {
  const desired = buildDesiredEffectMap(registrations);
  await deactivateStaleRuntimeEffects(desired);
  await activateDesiredRuntimeEffects(desired);
}

export async function deactivateStaleBackendPluginRuntimeEffects(
  registrations: readonly BackendPluginRuntimeEffectRegistration[]
): Promise<void> {
  const desired = buildDesiredEffectMap(registrations);
  await deactivateStaleRuntimeEffects(desired);
}

export async function activateDesiredBackendPluginRuntimeEffects(
  registrations: readonly BackendPluginRuntimeEffectRegistration[]
): Promise<void> {
  const desired = buildDesiredEffectMap(registrations);
  await activateDesiredRuntimeEffects(desired);
}

async function deactivateStaleRuntimeEffects(
  desired: ReadonlyMap<string, BackendPluginRuntimeEffectRegistration>,
  reason: BackendPluginRuntimeDeactivationReason = 'plugin-deactivation',
): Promise<void> {
  beginStaleEffects(desired, reason);
  for (const [effectKey, active] of activeEffects) {
    const deactivationReason = active.deactivationReason;
    if (!deactivationReason) continue;
    // 半停实例不能在重新启用时复用；失败仍保留 owner，下一次同步先完成旧清理。
    await runEffectStep(active.pluginId, active.effectId, 'deactivate', () =>
      active.effect.deactivate(deactivationReason)
    );
    activeEffects.delete(effectKey);
  }
}

function beginEffectDeactivation(
  active: ActiveRuntimeEffect,
  reason: BackendPluginRuntimeDeactivationReason,
): void {
  // 停用开始后的宿主退出仍在收尾同一批任务，保留首次触发的原因。
  if (active.deactivationReason) return;
  active.effect.beginDeactivation?.();
  active.deactivationReason = reason;
}

function beginStaleEffects(
  desired: ReadonlyMap<string, BackendPluginRuntimeEffectRegistration>,
  reason: BackendPluginRuntimeDeactivationReason,
): void {
  for (const [key, active] of activeEffects)
    // 同 ID 的新版 artifact 也须先收尾旧实例，再让新实例取得资源。
    if (active.deactivationReason || desired.get(key)?.effect !== active.effect)
      beginEffectDeactivation(active, reason);
}

async function activateDesiredRuntimeEffects(
  desired: ReadonlyMap<string, BackendPluginRuntimeEffectRegistration>
): Promise<void> {
  for (const [effectKey, registration] of desired) {
    if (activeEffects.has(effectKey)) {
      continue;
    }
    await runEffectStep(
      registration.pluginId,
      registration.effect.id,
      'activate',
      registration.effect.activate
    );
    activeEffects.set(effectKey, {
      pluginId: registration.pluginId,
      effectId: registration.effect.id,
      effect: registration.effect,
    });
  }
}

export async function clearSyncedBackendPluginRuntimeEffectsForTests(): Promise<void> {
  await deactivateStaleRuntimeEffects(new Map());
}

function buildDesiredEffectMap(
  registrations: readonly BackendPluginRuntimeEffectRegistration[]
): Map<string, BackendPluginRuntimeEffectRegistration> {
  const desired = new Map<string, BackendPluginRuntimeEffectRegistration>();
  for (const registration of registrations) {
    const effectId = normalizeEffectId(registration.effect.id, registration.pluginId);
    const effectKey = buildEffectKey(registration.pluginId, effectId);
    if (desired.has(effectKey)) {
      const message = `runtime effect 重复声明: ${effectKey}`;
      recordRuntimeEffectError(registration.pluginId, effectId, message);
      throw new Error(`[plugin-registry] ${message}`);
    }
    desired.set(effectKey, registration);
  }
  return desired;
}

async function runEffectStep(
  pluginId: PluginId,
  effectId: string,
  step: 'activate' | 'deactivate',
  fn: () => void | Promise<void>
): Promise<void> {
  try {
    await withActionActor({ kind: 'plugin', pluginId }, fn);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordRuntimeEffectError(pluginId, effectId, `runtime effect ${step} failed: ${message}`);
    throw error;
  }
}

function normalizeEffectId(effectId: string, pluginId: PluginId): string {
  const normalized = effectId.trim();
  if (normalized.length > 0) {
    return normalized;
  }

  const message = `插件声明了空 runtime effect id: ${pluginId}`;
  recordRuntimeEffectError(pluginId, '', message);
  throw new Error(`[plugin-registry] ${message}`);
}

function buildEffectKey(pluginId: PluginId, effectId: string): string {
  return `${pluginId}:${effectId}`;
}

function recordRuntimeEffectError(pluginId: PluginId, effectId: string, message: string): void {
  pluginDiagnostics.record({
    level: 'error',
    pluginId,
    capability: 'runtimeEffect',
    message: effectId ? `${effectId}: ${message}` : message,
  });
}
