import type { ActionActor, ActionRunActor } from '../definitions/actionLedger';

/** 执行者与发起者独立。外部调用和自动化可由一次运行触发，也可以完全没有对话。 */
export function actionActorRun(actor: ActionActor | undefined | null): ActionRunActor | undefined {
  if (actor?.kind === 'external' || actor?.kind === 'automation') return actor.run;
  if (actor?.kind === 'run' || actor?.kind === 'subrun') return actor;
  return undefined;
}
