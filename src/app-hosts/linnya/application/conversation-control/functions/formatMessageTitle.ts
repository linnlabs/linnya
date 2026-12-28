const MESSAGE_TITLE_CHARS = 40;

/**
 * 由后端新建的会话用消息第一行的开头当标题（CLI `send`、把评论交给 Agent）。不带调用方名称：侧栏很窄，
 * 名称在前会把能区分对话的内容挤掉，而谁发的在每条消息上已经标出。后端发起的运行不经过界面的自动起标题，
 * 不给标题就会一直显示数据库默认的 New Chat，用户在侧栏里分不出哪段是哪件事。
 */
export function formatMessageTitle(message: string): string {
  const firstLine = message.trim().split(/\r?\n/u, 1)[0]?.replace(/\s+/gu, ' ') ?? '';
  const characters = Array.from(firstLine);
  return characters.length > MESSAGE_TITLE_CHARS
    ? `${characters.slice(0, MESSAGE_TITLE_CHARS).join('')}…`
    : firstLine;
}
