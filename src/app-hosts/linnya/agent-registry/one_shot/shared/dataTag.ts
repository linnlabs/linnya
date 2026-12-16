/** 保留代码、Markdown 等原文，只转义可能提前结束本段数据的同名标签。 */
export function dataTag(name: string, text: string): string {
  const data = text.replace(new RegExp(`</?${name}\\s*>`, 'gi'), tag => `&lt;${tag.slice(1)}`);
  return `<${name}>\n${data}\n</${name}>`;
}
