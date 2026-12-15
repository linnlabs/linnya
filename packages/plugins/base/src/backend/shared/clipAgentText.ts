/**
 * 给 Agent 的输出里，长文字只给开头并标明截断，全文由 Agent 另用 read row 读。
 *
 * 为什么集中在这里：任务列表、领取回执、查找结果、CSV 预检都要截，标记必须一致，
 * Agent 才能凭同一个结尾认出“这不是全文”。按码点截，不把一个字的代理对切成两半。
 */
export const AGENT_TEXT_CLIP_MARK = '…（已截断）';

export function clipAgentText(text: string, limit: number, hint = ''): string {
  if (text.length <= limit) return text;
  const end = /[\uD800-\uDBFF]/.test(text[limit - 1] ?? '') ? limit - 1 : limit;
  return `${text.slice(0, end)}${AGENT_TEXT_CLIP_MARK}${hint}`;
}
