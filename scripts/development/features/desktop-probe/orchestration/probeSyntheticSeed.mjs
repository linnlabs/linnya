import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { ProbeError } from '../definitions/probeContract.mjs';
import { changeProbeInstance, probeStatus } from './probeInstances.mjs';

const cliRoot = new URL('../../../../../apps/linnya-cli/src/orchestration/', import.meta.url);
const seedManifestFile = root => join(root, 'synthetic-seed.json');
const projectName = 'Probe Explore 001';

export async function openSeedCommandClient(session) {
  const { runCli } = await tsImport('./runCli.ts', cliRoot.href);
  const { createConversationControlConnection } = await tsImport('./createConversationControlConnection.ts', cliRoot.href);
  const client = await createConversationControlConnection({ connectionFile: session.connectionFile }).connect();
  return async (...args) => {
    let output = '';
    let error = '';
    const exit = await runCli(args, {
      // 复用真实 CLI 的解析与握手，一次建连即可批量写数百个项目。
      connection: { connect: async () => client },
      io: { write: value => { output += value; }, writeError: value => { error += value; } },
    });
    if (exit !== 0) throw new ProbeError('FIXTURE_FAILED', error || output);
    return JSON.parse(output);
  };
}

function sampleDocuments(size) {
  const files = [
    ['资料/行业报告.md', '# 行业报告\n\n这是探针生成的样本。'],
    ['资料/访谈/纪要.md', '# 访谈纪要\n\n合成记录。'],
    ['计划.md', '# 计划\n\n准备测试。'],
    ['资料/演示稿.slides', 'compose({ title: "Probe", slides: [createSlide()] });'],
  ];
  if (size === 's4') {
    const directory = Array.from({ length: 12 }, (_, i) => `层级-${i + 1}`).join('/');
    for (let i = 1; i <= 24; i++) files.push([`${directory}/文档-${i}.md`, `# 合成文档 ${i}`]);
  }
  return files;
}

export function requireUnusedProbeName(name) {
  if (name === 'default' || existsSync(probeStatus(name).root)) {
    throw new ProbeError('BUSY', '探索命令需要一个尚未使用的 --name');
  }
}

export async function createSyntheticSeed(name, size, projectCount, connect) {
  requireUnusedProbeName(name);
  const launch = { name, explore: true, window: 'hidden' };
  const session = await changeProbeInstance('up', launch, { fresh: true });
  let manifest;
  try {
    const cli = await openSeedCommandClient(session);
    const projects = [];
    // 项目列表按创建时间倒序；把富项目放在首屏，S4 无需扫几百行才能找到试点。
    for (let n = projectCount; n >= 1; n--) {
      const label = `Probe Explore ${String(n).padStart(3, '0')}`;
      const { project } = await cli('projects', 'create', label);
      projects.push({ label, id: project.project_id });
    }
    projects.reverse();
    const files = ['editor', 'chat', 'slides', 'canvas', 'base'].includes(size) ? [] : sampleDocuments(size);
    for (const [path, content] of files) {
      await cli('tools', 'call', 'write_file', '--project', projects[0].id,
        '--args-json', JSON.stringify({ locator: `workspace:/${path}`, content }));
    }
    let chat;
    let editor;
    let canvas;
    let slides;
    let base;
    let manifestWrites;
    if (['editor', 'chat', 'slides', 'canvas', 'base'].includes(size)) {
      const { cdp } = await connect(name);
      try {
        if (size === 'chat') {
          const { createChatSeed } = await import('./probeChatSeed.mjs');
          chat = await createChatSeed(cli, session, projects[0].id, cdp);
        } else if (size === 'canvas') {
          const { createCanvasSeed } = await import('./probeCanvasSeed.mjs');
          canvas = await createCanvasSeed(cli, session, projects[0].id, cdp);
        } else if (size === 'base') {
          const { createBaseSeed } = await import('./probeBaseSeed.mjs');
          base = await createBaseSeed(cli, session, projects[0].id, cdp);
        } else if (size === 'slides') {
          const { createSlidesSeed } = await import('./probeSlidesSeed.mjs');
          ({ ids: slides, writes: manifestWrites } = await createSlidesSeed(cli, session, projects[0].id, cdp));
        } else {
          const { createEditorSeed } = await import('./probeEditorSeed.mjs');
          editor = await createEditorSeed(cli, session, projects[0].id, cdp);
        }
      } finally {
        cdp.close();
      }
    }
    manifest = {
      version: 1, size, projectCount, chat, editor, canvas, slides, base, slidesWrites: manifestWrites,
      documents: base ? Object.keys(base).filter(key => key !== 'meta').length : canvas ? Object.keys(canvas).length : chat ? 1 : editor ? Object.keys(editor).length : slides ? Object.keys(slides).length : files.length,
      primary: { name: projectName, id: projects[0].id }, projects,
    };
  } finally {
    await changeProbeInstance('stop', launch);
  }
  const path = seedManifestFile(session.root);
  writeFileSync(path, JSON.stringify(manifest, null, 2), { mode: 0o600 });
  return { seed: manifest, manifest: path };
}

export function readStoppedProbeSeed(name) {
  const session = probeStatus(name);
  const path = seedManifestFile(session.root);
  if (session.state !== 'stopped' || !existsSync(path)) {
    throw new ProbeError('SEED_REQUIRED', '探索需要 probe seed 生成并已经停止的合成种子');
  }
  return { seed: JSON.parse(readFileSync(path, 'utf8')), cloneData: join(session.root, 'workspace') };
}
