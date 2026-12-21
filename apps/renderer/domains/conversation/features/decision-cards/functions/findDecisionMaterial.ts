import {
  normalizeDecisionHref, type DecisionCard, type DecisionMaterial, type DecisionMaterialState,
} from '@app/schemas/conversation-decisions';

export interface PinnedDecisionMaterial {
  readonly material: DecisionMaterial;
  readonly state: DecisionMaterialState;
}

/** 正文里的地址对应哪一项固定下来的材料；网页和网络图片没有对应项。 */
export function findDecisionMaterial(card: DecisionCard, href: string): PinnedDecisionMaterial | null {
  const key = normalizeDecisionHref(href);
  const index = card.proposal.materials.findIndex(material => material.href === key);
  return index < 0 ? null : { material: card.proposal.materials[index], state: card.material_states[index] };
}
