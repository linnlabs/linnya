/**
 * 与对话标题并排显示时的执行者名称。
 * 外部终端新建的对话，标题本来就以它的名称开头（“名称 · 时间”），再写一遍只会读成重复。
 */
export function agentLabelBesideConversation(
  agentLabel: string | null | undefined,
  conversationTitle: string | null | undefined
): string | null {
  if (!agentLabel || conversationTitle?.startsWith(`${agentLabel} · `)) return null;
  return agentLabel;
}
