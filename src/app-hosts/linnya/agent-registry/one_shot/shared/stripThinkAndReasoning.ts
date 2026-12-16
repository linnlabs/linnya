export function stripThinkAndReasoning(rawResponse: string): string {
  return rawResponse
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^\s*reasoning[:：]\s*/gim, '')
    .replace(/^\s*思考[:：]\s*/gim, '')
    .replace(/^\s*thought[:：]\s*/gim, '')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
}
