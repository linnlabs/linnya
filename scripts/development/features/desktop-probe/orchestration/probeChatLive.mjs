import { waitFor } from '../infrastructure/cdpClient.mjs';
import { answer, composer, modelTrigger, tool } from './probeChatSeed.mjs';

const question = {
  title: '确认采样方案',
  questions: [
    { id: 'site', type: 'single', question: '从哪里开始？', required: true, allowOther: true,
      options: [{ id: 'north', label: '北岸' }, { id: 'south', label: '南岸' }] },
    { id: 'items', type: 'multi', question: '复查哪些指标？', allowOther: true,
      options: [{ id: 'temperature', label: '水温' }, { id: 'height', label: '水位' }] },
    { id: 'memo', type: 'text', question: '备注' },
  ],
};
const plan = { goal: '检查两岸水位', constraints: [], current_phase: 'verify', current_plan: ['读取', '核对'],
  progress: '已读取', next_steps: ['逐站复核'], references: ['none'] };
// 只触碰分叉内新建的临时文件。对话目录内改名到字面路径免审批；目标以斜杠结尾可能是指向外部的链接，仍要审批。
const move = 'mkdir -p kept && touch tide-source.txt && mv tide-source.txt kept/';
// 组合命令不能整条记住，只有单条命令才有“更多允许方式”。这条会被拒绝，不会真的执行。
const singleMove = 'mv tide-source.txt kept/';
const approve = (id, command) => [tool(id, 'shell', { command }), answer(`${id}-end`, `${id} 结束。`)];
// 只建立未来的一次性只读任务，以验证回答尾卡。副本在本轮停止时销毁，绝不试运行或触发定时执行。
const nextYear = new Date().getFullYear() + 1;
const schedule = `linnya schedules create --name 潮位复核 --prompt 核对合成记录 --once ${nextYear}-12-01T09:00 --permission read_only`;
export const liveSessions = {
  'Tide-Skip': [tool('skip', 'ask', question), answer('skipped', '本次跳过。')],
  'Tide-Ask': [tool('choose', 'ask', question), answer('confirmed', '方案已记录。')],
  'Tide-Allow': approve('allow', move),
  'Tide-Deny': approve('deny', singleMove),
  // 只读取一行合成站名，不读取环境或系统凭据。进程归此对话，单次审批后用运行卡取消。
  'Tide-Station': [tool('station', 'shell', {
    command: 'read -r station && sleep 25', interactive: true, initial_wait_ms: 250, hard_timeout_seconds: 45,
  }), { ...answer('station-end', '测站输入已结束。'), hold: 'station' }],
  'Tide-Steer': [tool('plan', 'task_write', plan), { ...tool('list', 'list_files', { limit: 3 }), hold: 'wait' }, answer('end', '插话处理完成。')],
  'Tide-Retry': [{ kind: 'http_error', id: 'busy', status: 429 }, { kind: 'http_error', id: 'invalid', status: 400 }, answer('success', '恢复后请求成功。')],
  'Tide-Review': [
    tool('correct', 'write_file', { locator: 'workspace:/潮位手册.md', content: '# 两站水位\n\n南岸复核后为 6 米。' }),
    ...Array.from({ length: 7 }, (_, i) => tool(`write-${i}`, 'write_file', { locator: `workspace:/副表${i + 1}.md`, content: `第 ${i + 1} 个测站的读数。` })),
    answer('finished', '已更正手册并整理七份副表。'),
  ],
  'Tide-Task': [tool('schedule', 'shell', { command: schedule }), answer('created', '已安排潮位复核。')],
};

export async function exerciseLiveChat({ run, seed, check }, server) {
  const click = (label, selector) => run.action(label, 'click', { selector });
  const press = key => run.action(key, 'press', undefined, { key });
  const text = value => run.action(`填写 ${value}`, 'type', { selector: composer }, { text: value });
  const has = selector => run.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
  const ready = selector => waitFor(() => has(selector), selector, 6500);
  const currentId = () => run.evaluate(`(async () => (await import('/apps/renderer/domains/conversation/store/assistantStore.ts')).useAssistantStore().activeConversationId)()`);
  const finish = async value => {
    await waitFor(() => run.evaluate(`document.querySelector('.conversation-chat-surface').innerText.includes(${JSON.stringify(value)}) && !!document.querySelector('.send-button:not(.is-running)')`), value, 12000);
    await run.checkpoint(value);
  };
  const scenario = (label, key, prompt, exercise) => check(label, async () => {
    run.setSurface(label);
    await click('新建项目对话', '.app-header-right [aria-label=新对话]');
    await click('选择回环脚本', modelTrigger);
    // 模型列表超过面板高度后，后几项仍在窗口内，却会被列表自身裁切。先滚动选项再按名称重新定位。
    const model = `Tide-${key}`;
    const item = (await run.scene()).entries.find(entry => entry.role === 'option' && entry.name === model && entry.visible);
    if (item && !item.at) await run.reveal({ selector: item.selector }, model);
    await run.action(`选择 ${key}`, 'click', { name: model, role: 'option' });
    await text(prompt);
    await press('Enter');
    await exercise();
  });
  await scenario('等待用户填写问卷', 'Ask', '请确认采样方案。', async () => {
    await ready('.questionnaire-actions button');
    await run.checkpoint('等待回答，必填项未选');
    const before = await currentId();
    await click('选择北岸', '.radio-option:first-child');
    await click('单选其他', '.radio-option.other-option');
    await run.fill('自定义测站', { selector: '.radio-option .other-input' }, '河口');
    await click('选择水温', '.checkbox-option:first-child');
    await click('选择水位复选框', '.checkbox-option:nth-child(2) label');
    await click('其他指标复选框', '.checkbox-option.other-option label');
    await click('反选其他', '.checkbox-option.other-option');
    await click('多选其他', '.checkbox-option.other-option');
    await run.fill('自定义指标', { selector: '.checkbox-option .other-input' }, '盐度');
    await run.fill('填写备注', { selector: '.question-item textarea' }, '需要两次复核');
    const submitted = await click('提交问卷', '.questionnaire-actions .actions-right button:last-child');
    await finish('方案已记录');
    const after = await currentId();
    run.check('form', '回答后同一对话继续', before === after && !!before, { before, after });
    run.verify(submitted, before === after);
  });
  await scenario('快捷键跳过问卷', 'Skip', '先列出问题。', async () => {
    const waiting = '.questionnaire-actions button:not(:disabled)';
    await ready(waiting);
    // 发送后焦点还在输入框。跳过之后无法再回答，所以在卡片以外按 Esc 不能算作跳过。
    await press('Escape');
    const kept = await has(waiting);
    run.check('business-assertion', '在输入框里按 Esc，提问仍在等待', kept, { kept });
    if (!kept) return;
    await click('把焦点放到备注', '.question-item textarea');
    await run.checkpoint('焦点在卡片里');
    await press('Escape');
    await finish('本次跳过');
  });
  for (const allow of [false, true]) {
    await scenario(allow ? '命令审批往返与单次同意' : '拒绝命令', allow ? 'Allow' : 'Deny', '整理临时文件。', async () => {
      const command = '.command-approval-command';
      await ready(command);
      await run.checkpoint('等待确认移动');
      if (allow) {
        const id = await currentId();
        await run.openDocument(seed.chat.report, '审批时切到来源报告');
        await run.openDocument(id, '返回待审批对话');
        await ready(command);
        const displayed = await run.evaluate(`document.querySelector('${command}').textContent.trim()`);
        run.check('round-trip', '回来仍显示同一条命令', displayed === move, { displayed });
        if (displayed !== move) return;
      } else {
        await click('展开审批选项', '.command-approval-menu-trigger');
        await press('Escape');
        run.check('approval-menu', '收起选项后审批仍在等待', await has(command), { waiting: true });
      }
      const approval = await click(allow ? '仅允许本次' : '拒绝', allow ? '.command-approval-allow-once-button' : '.command-approval-deny-action button');
      await finish(allow ? 'allow 结束' : 'deny 结束');
      run.verify(approval, !await has(command));
      await click('展开命令回执', '.turn-work-fold');
      if (await has('.tool-card__header')) await click('展开命令输出', '.tool-card__header');
      if (await has('.command-execution-card__copy')) await click('复制命令和输出', '.command-execution-card__copy');
    });
  }
  await scenario('交互命令与受保护输入', 'Station', '输入合成站名后取消等待。', async () => {
    const input = '.command-execution-card__protected-input';
    const approve = '.command-approval-allow-once-button';
    const dialog = '.command-protected-input';
    await ready(`${approve},${input}`);
    if (await has(approve)) await click('仅允许本次输入', approve);
    await ready(input);
    await click('展开交互命令', '.tool-registry-card:has(.command-execution-card) .tool-card__header');
    await click('输入站名', input);
    await click('取消受保护输入', '.command-protected-input__actions button:first-child');
    await click('重新输入站名', input);
    await press('Escape');
    await click('从命令卡恢复站名输入', input);
    await run.action('填写合成站名', 'type', { selector: `${dialog} input` }, { text: 'north' });
    const submit = await click('提交站名', '.command-protected-input__actions button:last-child');
    await run.match(`!document.querySelector('${dialog}')`, '提交关闭面板');
    const cancel = await click('取消命令', '.command-execution-card__cancel');
    await run.match(`!document.querySelector('${input}')`, '命令不再接受输入');
    server.release('Tide-Station', 'station');
    await finish('测站输入已结束');
    run.verify(submit, true);
    run.verify(cancel, true);
  });
  await scenario('计划进度与运行中插话', 'Steer', '检查两岸水位。', async () => {
    await waitFor(() => server.observations().some(item => item.sessionId === 'Tide-Steer' && item.state === 'held'), '等待插话', 8000);
    await run.checkpoint('运行中');
    if (await has('.task-tray__bar')) {
      await click('查看计划', '.task-tray__bar');
      await click('折叠计划', '.task-tray__bar');
    }
    await text('再核对河口');
    await press('Enter');
    await ready('.steer-tray__item');
    await click('编辑待送达插话', '.steer-tray__actions button:first-child');
    const restored = await run.evaluate(`document.querySelector('${composer}').innerText.trim()`);
    run.check('round-trip', '待送达内容回到输入框', restored === '再核对河口', { restored });
    await click('重新发送插话', '.send-button');
    await click('撤回待送达内容', '.steer-tray__actions button:last-child');
    await text('先检查北岸');
    await press('Enter');
    await click('立即打断', '.steer-tray__link');
    server.release('Tide-Steer', 'wait');
    await finish('插话处理完成');
  });
  await scenario('限流重试与错误恢复', 'Retry', '重试刚才的分析。', async () => {
    await ready('.execution-notice');
    await run.checkpoint('请求被限流');
    await waitFor(() => has('.send-button[aria-label=恢复]'), '失败后允许恢复', 25000);
    await run.checkpoint('请求失败已暂停');
    await click('展开错误详情', '.execution-notice__details summary');
    const resume = await click('重新请求', '.send-button[aria-label=恢复]');
    await finish('恢复后请求成功');
    const requests = server.observations().filter(item => item.sessionId === 'Tide-Retry').map(item => item.responseKind);
    run.check('business-assertion', '限流自动重试，参数错误手动恢复', requests.join() === 'http_error,http_error,assistant_text', { requests });
    run.verify(resume, requests.length === 3);
  });
  await scenario('多文档修改与审阅', 'Review', '校对两岸水位并补全副表。', async () => {
    await finish('已更正手册');
    await ready('.run-document-changes-note');
    await click('展开本轮改动', '.run-document-changes-note');
    await click('显示其余改动', '.run-document-changes-list__more');
    const count = await run.evaluate('document.querySelectorAll(".run-document-changes-row").length');
    run.check('business-assertion', '全部改动与本轮写入数一致', count === 8, { count });
    const id = await currentId();
    await click('打开改动文档', '.run-document-changes-row');
    await run.openDocument(id, '回到本轮改动');
    await ready('.run-document-changes-note');
    if (!await has('.run-document-changes-row')) await click('重新展开改动', '.run-document-changes-note');
    await click('打开改动文档的审阅或历史', 'button.run-document-changes-row__action');
  });
  await scenario('回答尾部的定时任务', 'Task', '在项目中安排一次只读复核。', async () => {
    await ready('.command-approval-command');
    const command = await run.evaluate(`document.querySelector('.command-approval-command').textContent.trim()`);
    run.check('business-assertion', '只批准副本内一次性只读计划', command === schedule, { command });
    if (command !== schedule) return;
    await click('仅允许创建本次计划', '.command-approval-allow-once-button');
    await finish('已安排潮位复核');
    const card = '.run-scheduled-task-card';
    await ready(card);
    const name = await run.evaluate(`document.querySelector('${card}__name').textContent.trim()`);
    const view = await click('查看本轮的定时任务', `${card} button`);
    const title = await run.match(`document.querySelector('.scheduled-task-detail__title')?.innerText.trim()`, '只读任务详情');
    run.check('business-assertion', '尾卡和详情指向本轮同一计划', name === '潮位复核' && title === name, { name, title });
    run.verify(view, title === name);
  });
}
