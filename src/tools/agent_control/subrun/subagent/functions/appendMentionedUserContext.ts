import type { AgentUserQuote } from 'src/app-hosts/linnya/context/agent/contracts';

/**
 * 用户点名某个 Agent 时，把用户原话和引用内容附在当前 Agent 写的交接之后，不全靠转述。
 * 一条消息可能同时点了几个 Agent，所以写明只做自己那一份。
 */
export function appendMentionedUserContext(input: {
  readonly handoff: string;
  readonly agentName: string;
  readonly userMessage: string;
  readonly userQuote?: AgentUserQuote;
}): string {
  const quotes = (input.userQuote?.items ?? []).map(item => item.text.trim()).filter(Boolean);
  return [
    input.handoff,
    `The user asked for you by name (@${input.agentName}). Their original message follows; where the handoff above differs from it, follow the user's words. If the message also asks other agents for something, do only your part.`,
    `<user_original_message>\n${input.userMessage.trim()}\n</user_original_message>`,
    ...(quotes.length > 0 ? [`<user_quote>\n${quotes.join('\n\n')}\n</user_quote>`] : []),
  ].join('\n\n');
}
