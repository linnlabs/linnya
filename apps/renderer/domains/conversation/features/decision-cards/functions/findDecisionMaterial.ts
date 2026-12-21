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

/** 提卡后变过或已不在的材料叫什么，供作答处点名。图片可能没有替代文字，用文件名代替。 */
export function listStaleMaterialNames(card: Pick<DecisionCard, 'proposal' | 'material_states'>): string[] {
  return card.proposal.materials
    .filter((_, index) => card.material_states[index] !== 'current')
    .map(({ title, href }) => title || href.slice(href.lastIndexOf('/') + 1));
}
