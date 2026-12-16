import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import { remoteImageUrl } from '@/shared/utils/remoteImage';

const markdown = new MarkdownIt({ html: false, breaks: true });
const renderImage = markdown.renderer.rules.image;

// Skill 可能来自他人，只是选中它不应向外部网站发请求。与文件编辑器一致，远程图片只留文字；
// 卡片整体是编辑入口，所以这里不做成可点击的链接，打开文件后再点。
markdown.renderer.rules.image = (tokens, index, options, env: { remoteImageLabel: string }, self) => {
  const token = tokens[index];
  if (!remoteImageUrl(token.attrGet('src'))) {
    return renderImage ? renderImage(tokens, index, options, env, self) : self.renderToken(tokens, index, options);
  }
  const alt = self.renderInlineAsText(token.children ?? [], options, env).trim();
  return markdown.utils.escapeHtml(alt || env.remoteImageLabel);
};

/** 元数据已在卡片标题展示，预览只渲染正文；这一步绝不回写 Skill 原文。 */
export function projectSkillPreview(path: string, content: string, remoteImageLabel: string): { html: string } | { text: string } {
  if (!/\.(md|markdown)$/i.test(path)) return { text: content };
  const body = path === 'SKILL.md'
    ? content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    : content;
  // 预览卡片本身是编辑入口，正文不嵌套可聚焦链接，避免点击链接同时打开编辑器。
  return { html: DOMPurify.sanitize(markdown.render(body, { remoteImageLabel }), { FORBID_TAGS: ['a'] }) };
}
