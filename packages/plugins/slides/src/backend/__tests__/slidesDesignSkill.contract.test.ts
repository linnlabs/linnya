import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseSkillFile } from 'src/features/skills/frontmatter';

const slidesPackageDirectory = path.resolve(import.meta.dirname, '../../..');
const skillRoot = path.join(slidesPackageDirectory, 'resources/skills/slides-design');
const skillPath = path.join(skillRoot, 'SKILL.md');

describe('slides-design Skill 产品合同', () => {
  const rawSkill = fs.readFileSync(skillPath, 'utf-8');
  const parsed = parseSkillFile(rawSkill, skillPath, 'slides-design');

  it('frontmatter 可被 Linnya 解析，description 同时说明能力和触发场景', () => {
    expect(parsed).not.toBeNull();
    expect(parsed?.frontmatter.name).toBe('slides-design');
    expect(parsed?.frontmatter.description).toMatch(/Plan.+create.+edit.+inspect.+visually verify/iu);
    expect(parsed?.frontmatter.description).toMatch(/Use for.+PPT.+presentation.+slides/iu);
  });

  it('Default Agent 与 Slides Agent 共用同一份计划审批分支', () => {
    const body = parsed?.body ?? '';

    expect(body).toMatch(/有\s*`ppt_plan`/u);
    expect(body).toMatch(/(?:若无|没有|无)\s*`ppt_plan`/u);
    expect(body).toContain('visualDirection: { concept, composition, signature }');
    expect(body).toMatch(/若无\s*`ppt_plan`[\s\S]+相同结构/u);
    expect(body).toContain('等待用户明确批准');
    expect(body).toContain('局部内容、数据或样式修改');
  });

  it('正式能力不依赖专用 Slides 工具，并提供 CLI inspect 主路径', () => {
    const body = parsed?.body ?? '';

    expect(body).toContain('专用 Slides 工具存在时只能作为加速器');
    expect(body).toContain('linnya slides inspect --presentation <id>');
    expect(body).toContain('presentation_id');
    expect(body).toContain('details.presentationId');
    // export 子命令给外部 Agent 取文件；Linnya 里的 Agent 仍引导用户走界面导出，不自行导出。
    expect(body).toContain('Linnya 内置 Agent 说明产品界面“更多”菜单的导出入口，不要自行导出');
    expect(body).toContain('Linnya 之外的 Agent 用 `linnya slides` 的 `export` 子命令');
  });

  it('资源地图将语法说明、类型真值、设计建议与可执行示例分开', () => {
    const body = parsed?.body ?? '';

    expect(body).toContain('references/syntax.md');
    expect(body).toContain('references/layoutPrimitives.d.ts');
    expect(body).toContain('references/design.md');
    expect(body).toContain('references/examples/');
    expect(fs.existsSync(path.join(skillRoot, 'references/syntax.md'))).toBe(true);
    expect(fs.existsSync(path.join(skillRoot, 'references/examples/complete-deck.js'))).toBe(true);
  });

  it('真实试跑反复出现的审美问题写进设计规则', () => {
    const design = fs.readFileSync(path.join(skillRoot, 'references/design.md'), 'utf-8');
    const syntax = fs.readFileSync(path.join(skillRoot, 'references/syntax.md'), 'utf-8');
    // 表格默认底色贴着所在页、字色自动可读；卡片侧边色条是 AI 模板感；字少的稿子页数要多。
    expect(design).toContain('**表格默认样式**');
    expect(syntax).toContain('正文用表格所在页的底色');
    expect(design).toContain('左侧加一条竖色条');
    expect(design).toContain('字越少，页数越多');
    expect(design).toContain('30 页以上');
    expect(design).toContain('**对比只给一张表**');
    expect(design).toContain('**少字但空洞**');
  });

  it('素材参考教“原件在谁手里”与许可三档，纹样按题材现找', () => {
    const assets = fs.readFileSync(path.join(skillRoot, 'references/assets.md'), 'utf-8');
    expect(assets).toContain('## 去哪找：先想原件在谁手里');
    expect(assets).toContain('原件方所在地的语言');
    expect(assets).toContain('image_search');
    expect(assets).toContain('## 许可：按用途分三档');
    expect(assets).toContain('B 署名引用');
    expect(assets).toContain('仅限非商用引用');
    expect(assets).toContain('没有现成的纹样库');
    // 用途默认按非商用；旧口径“看不出用途时按商用处理”不能再出现。
    expect(assets).not.toContain('按商用处理');
  });
});
