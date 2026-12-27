import type Database from 'better-sqlite3';
import { z } from 'zod';
import {
  DecisionImageRefSchema, DecisionMaterialSchema, DecisionProposalSchema, normalizeDecisionHref, type DecisionImageRef, type DecisionMaterial,
} from '@app/schemas/conversation-decisions';

// 旧合同仅供本次升级使用。先前存的是文字和提卡时的版本，不应重新打开文件或按今天的路径查文档。
const text = z.string();
const legacy = z.object({
  change: text, approach: text.nullable(), reason: text,
  materials: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('image'), title: text, image: DecisionImageRefSchema }),
    z.object({ kind: z.literal('comparison'), title: text, before: DecisionImageRefSchema, after: DecisionImageRefSchema }),
    z.object({ kind: z.literal('document'), title: text, node_id: text, path: text, version: text.nullable() }),
  ])),
  title: text, options: DecisionProposalSchema.shape.options, recommended_option_id: text.nullable(), meanwhile: text.nullable(),
});

function link(title: string, address: string) {
  const label = title.replace(/[\\[\]]/gu, '\\$&').replace(/\n/gu, ' ');
  const href = address.replace(/</gu, '%3C').replace(/>/gu, '%3E');
  return `[${label}](<${href}>)`;
}

function convert(value: unknown) {
  const { change, approach, reason, materials: previous, ...proposal } = legacy.parse(value);
  const paragraphs = [change, approach, reason].filter(Boolean);
  const references = new Map<string, DecisionMaterial>();
  function image(title: string, ref: DecisionImageRef) {
    const href = normalizeDecisionHref(ref.path);
    references.set(href, { kind: 'image', title, href, image: ref });
    return `!${link(title, ref.path)}`;
  }
  for (const item of previous) {
    switch (item.kind) {
      case 'comparison':
        paragraphs.push(`${image(`${item.title}（改前）`, item.before)} ${image(`${item.title}（改后）`, item.after)}`);
        break;
      case 'image': paragraphs.push(image(item.title, item.image)); break;
      case 'document': {
        const href = normalizeDecisionHref(item.path);
        if (!references.has(href)) references.set(href, DecisionMaterialSchema.parse({ ...item, href }));
        paragraphs.push(link(item.title, item.path));
        break;
      }
    }
  }
  return DecisionProposalSchema.parse({ ...proposal, body: paragraphs.join('\n\n'), materials: [...references.values()] });
}

/** 只替换提案 JSON。原卡的身份、答复、转交、撤回和送达记录仍在原处。 */
export function migrateV90ToV91DecisionBody(db: Database.Database): void {
  const rows = db.prepare<[], { id: string; proposal: string }>(
    `SELECT id, proposal_json AS proposal FROM conversation_decisions WHERE json_type(proposal_json, '$.body') IS NULL`,
  ).all();
  const update = db.prepare('UPDATE conversation_decisions SET proposal_json = ? WHERE id = ?');
  for (const row of rows) update.run(JSON.stringify(convert(JSON.parse(row.proposal))), row.id);
}
