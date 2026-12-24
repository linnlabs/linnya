import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tsImport } from 'tsx/esm/api';
import { menuOptionMarker } from '../functions/vueSourceEntries.mjs';

const css = selector => ({ selector });
const tab = id => css(`[data-tab-id="${id}"]`);
const option = value => css(`[${menuOptionMarker}=${JSON.stringify(value)}]`);
const legacyName = 'Probe Retired Model';
const bundledConnection = 'cerebras';
const bundledModel = 'gpt-oss-120b';
const retiredMember = 'probe-retired-cerebras';
const configuredSource = 'probe-cerebras';
const providerEndpointId = 'probe-cerebras-endpoint';
const providerCredentialId = `configured-provider:${configuredSource}`;
const host = new URL('../../../../../src/app-hosts/linnya/', import.meta.url);

export async function prepareOfflineModelCatalog(root) {
  const models = join(root, 'workspace', 'Models');
  mkdirSync(models, { recursive: true });
  // 旧连接已不存在时，真实目录读取流程应把这一条投影到“未归类”。夹具无需供应商凭据。
  const retired = {
    id: 'probe-retired', model_name: 'probe-retired', display_name: legacyName,
    catalog_source: 'user', billing_mode: 'byok', capabilities: ['chat'], ui_visibility: [],
    inference_endpoint_id: 'probe-absent-endpoint',
  };
  const { buildCustomCapabilityRegistration } = await tsImport('./application/custom-api-onboarding/functions/buildCustomCapabilityRegistration.ts', host.href);
  const group = 'Probe Offline Capabilities';
  const imageId = 'probe-offline-image';
  const endpointId = 'probe-offline-image-endpoint';
  const image = buildCustomCapabilityRegistration({
    api_format: 'openai_images_generations', model_kind: 'image_generation',
    base_url: 'http://127.0.0.1:1/v1', provider_name: group, endpoint_model_id: imageId,
  }, imageId, endpointId);
  const discovery = new URL('../../../../../packages/provider-catalog/src/features/catalog-admission/functions/', import.meta.url);
  const { getProviderModelDiscoveryPolicy } = await tsImport('./getProviderModelDiscoveryPolicy.ts', discovery.href);
  // 修复流程先尝试在线发现。只允许安装包目录驱动的来源进入这条探针路径。
  if (getProviderModelDiscoveryPolicy(bundledConnection)) throw new Error('探针修复夹具只使用安装包内的供应商目录');
  const { providerCatalog } = await tsImport('@linnya/provider-catalog', import.meta.url);
  const { providerOnboardingRuntimeBindingRegistry, resolveProviderOnboardingModelRuntimeBinding } =
    await tsImport('./adapters/inference/features/provider-onboarding-binding/index.ts', host.href);
  const { buildDirectProviderModelRegistration } =
    await tsImport('./application/provider-onboarding/functions/buildDirectProviderModelRegistration.ts', host.href);
  const modelDefinition = providerCatalog.getConnection(bundledConnection)?.connection.models
    .find(model => model.id === bundledModel);
  const binding = providerOnboardingRuntimeBindingRegistry.get(bundledConnection);
  if (!modelDefinition || !binding) throw new Error('探针修复夹具缺少随包模型定义或运行时绑定');
  const { endpoint: inferenceEndpoint } = buildDirectProviderModelRegistration({
    modelId: retiredMember,
    endpointResourceId: providerEndpointId,
    providerModel: modelDefinition,
    binding: resolveProviderOnboardingModelRuntimeBinding(binding, bundledModel),
    credentialReference: { kind: 'stored_secret', credential_id: providerCredentialId },
  });
  // 保留可更新 Key 的连接，模型本身缺 route 仍会在启动时停用。
  const providerRetired = { ...retired, id: retiredMember, model_name: bundledModel,
    display_name: 'Probe Retired Cerebras', inference_endpoint_id: providerEndpointId };
  writeFileSync(join(models, 'user_models.json'), JSON.stringify({
    version: '5.0.0', last_updated: '2026-01-01T00:00:00.000Z',
    inference_endpoints: [
      inferenceEndpoint.endpoint,
      { ...image.endpoint.endpoint, credential_reference: { kind: 'none' } },
    ],
    custom_api_groups: [{ name: group, inference_endpoint_ids: [endpointId] }],
    models: [retired, providerRetired, { ...image.model, inference_endpoint_id: endpointId }],
  }), { mode: 0o600 });
  // 正式来源归属仍在，对话模型页才能在用户更新 Key 后原位修复这个停用成员。
  writeFileSync(join(models, 'provider_configurations.json'), JSON.stringify({
    version: '3.0.0', last_updated: '2026-01-01T00:00:00.000Z', legacy_formal_provider_migration: 'completed',
    configured_providers: [{ id: configuredSource, provider_definition_id: bundledConnection, provider_connection_definition_id: bundledConnection,
      models: [{ provider_model_id: bundledModel, model_config_id: providerRetired.id }] }],
    pending_model_registrations: [], pending_model_removals: [],
  }), { mode: 0o600 });
}

export async function exerciseSettingsCoverage(run, check, session) {
  const click = (label, target) => run.action(label, 'click', target);
  const press = (label, key) => run.action(label, 'press', undefined, { key });
  const ready = selector => run.match(`Boolean(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length)`, selector);

  await check('给合成模型添加视觉能力', async () => {
    await click('打开对话模型', tab('chat-models'));
    const source = (await run.scene()).entries.find(entry => entry.at && entry.role === 'button' && entry.name === 'Probe Local Provider');
    await click('选中回环模型来源', { entry: source });
    const model = '.model-visibility-model-list [data-model-id]:has(.settings-list-row-title)';
    await ready(model);
    const chatId = await run.evaluate(`[...document.querySelectorAll(${JSON.stringify(model)})]
      .find(row => row.querySelector('.settings-list-row-title')?.textContent.trim() === 'probe-l0-model')?.dataset.modelId`);
    const row = `[data-model-id=${JSON.stringify(chatId)}]`;
    const openDetails = () => click('打开回环模型详情', css(`${row} .settings-list-row-main`));
    await openDetails();
    await ready('.model-details-footer');
    // 先取消名称与限额的草稿，后续辅助模型仍须使用原来的合成名称。
    for (const [label, selector, text] of [
      ['演练显示名称', '.model-details-content input[placeholder="请输入自定义名称（必填）"]', '合成模型草稿'],
      ['演练模型名称', '.model-details-content input[placeholder="例如：gpt-4o"]', 'probe-model-draft'],
      ['演练上下文限额', '#model-context-window-tokens', '8192'],
      ['演练输出限额', '#model-max-output-tokens', '2048'],
    ]) {
      await run.reveal(css(selector));
      await run.fill(label, css(selector), text);
    }
    await press('取消模型详情草稿', 'Escape');
    await openDetails();
    const visionSwitch = css('[role=dialog] label.switch-control:has(input[aria-label="支持视觉识别"])');
    await run.reveal(visionSwitch);
    await click('给合成模型开启视觉输入能力', visionSwitch);
    await click('保存合成视觉能力', { name: '保存并关闭', role: 'button' });
    const visibility = css(`${row} label.switch-control`);
    const isVisible = `document.querySelector(${JSON.stringify(visibility.selector + ' input')})?.checked`;
    await click('隐藏回环模型', visibility);
    await run.match(`${isVisible} === false`, '模型选择器隐藏合成模型');
    await click('恢复回环模型可见性', visibility);
    await run.match(`${isVisible} === true`, '模型选择器重新显示合成模型');
  });

  await check('编辑并取消回环供应商草稿', async () => {
    const dialog = '.provider-connection-edit-content';
    const edit = css('.model-visibility-models .model-visibility-provider-edit');
    await click('打开回环供应商编辑', edit);
    await ready(dialog);
    await run.fill('演练供应商名称', css(`${dialog} input[placeholder="例如：linnya.com"]`), 'Probe Provider Draft');
    await click('打开草稿的协议选择器', css(`${dialog} .select-trigger`));
    await click('将草稿切换到另一种兼容格式', option('openai_responses'));
    await run.fill('演练回环地址', css(`${dialog} input[placeholder="例如：https://api.openai.com/v1"]`), 'http://127.0.0.1:1/v1');
    await run.fill('演练供应商密钥', css(`${dialog} input[type="password"]`), 'probe-draft-only');
    // 地址和密钥只用于触发表单监听。取消避免产品验证提交的连接信息。
    await click('取消供应商编辑', css('.provider-connection-edit-footer .linnya-ui-button--secondary'));
    await run.match('document.querySelector(".model-visibility-models h4")?.textContent.trim() === "Probe Local Provider"', '保留回环供应商原名');
    await click('重新打开供应商编辑', edit);
    await ready(dialog);
    await click('用标题栏关闭供应商编辑', css(`[role=dialog]:has(${dialog}) .modal-close`));
  });

  await check('选择辅助与图像生成模型', async () => {
    await click('打开 AI 功能', tab('ai-features'));
    // 默认使用推荐配置，关闭后才出现各用途的选择框。
    await click('关闭推荐配置', css('label.switch-control:has(input[aria-label="使用推荐的配置"])'));
    const auxiliary = '[id^="conversationAuxiliaryModelSelect"] .select-trigger';
    await ready(auxiliary);
    await click('打开辅助模型选择器', css(auxiliary));
    await click('绑定合成辅助模型', { name: 'probe-aux-model', role: 'option' });
    await run.match(`document.querySelector(${JSON.stringify(auxiliary)})?.innerText.includes('probe-aux-model')`, '显示已绑定的合成辅助模型');

    // 只绑定离线目录里的图像模型。该设置只改偏好，不执行模型。
    const image = '#imageGenerationModelSelect .select-trigger';
    await click('打开图片生成', tab('image-generation'));
    await ready(image);
    await click('打开图像生成模型选择器', css(image));
    await click('绑定合成图像模型', option('probe-offline-image'));
    await run.match(`document.querySelector(${JSON.stringify(image)})?.innerText.includes('probe-offline-image')`, '显示已绑定的合成图像模型');
  });

  await check('切换 OCR 输入方式', async () => {
    await click('打开文件识别', tab('file-recognition'));
    await click('打开文档识别模型的添加表单', { name: '添加文档识别模型', role: 'button' });
    const ocrRow = await run.evaluate(`Array.from(document.querySelectorAll('[data-registration-kind="custom-capability"] > .settings-row'))
      .findIndex(row => row.querySelector('.settings-row-label')?.textContent.trim() === '输入方式')`);
    const ocr = css(`[data-registration-kind="custom-capability"] > .settings-row:nth-child(${ocrRow + 1}) .select-trigger`);
    await click('独立打开 OCR 模式选择器', ocr);
    await click('选择逐页图像识别', option('page_image'));
    await click('重新独立打开 OCR 模式选择器', ocr);
    await click('还原整份文档识别', option('document_upload'));
  });

  await check('查看离线失效模型', async () => {
    await click('回到对话模型', tab('chat-models'));
    await click('打开离线未归类来源', { name: '未归类的配置 1 个无效', role: 'button' });
    await click('打开失效模型移除确认', css('.model-visibility-invalid button[aria-label*="Probe Retired Model"]'));
    await press('取消移除失效模型', 'Escape');
  });

  await check('更新缺失的 Key 后用安装包目录修复失效模型', async () => {
    await click('选中失效正式来源', { name: 'Cerebras 1 个无效', role: 'button' });
    await run.match('!document.querySelector(".model-visibility-invalid-repair, .model-visibility-refresh-btn")', '缺 Key 时没有刷新入口');
    const { createProfileCredentialStorage } = await tsImport('./adapters/credential-storage/createProfileCredentialStorage.ts', host.href);
    const credentials = createProfileCredentialStorage({ profileRoot: join(session.root, 'user-data') });
    try {
      await click('打开凭据表单', css('.model-visibility-credential-actions .linnya-ui-button--primary'));
      const keyInput = '.direct-provider-credential-field input';
      await ready(keyInput);
      await run.fill('填写合成 Key', css(keyInput), 'probe-bundled-repair-only');
      await click('保存隔离 profile 的 Key', css('.direct-provider-credential-footer .linnya-ui-button--primary'));
      await ready('.model-visibility-invalid-repair');
      await click('触发本机目录修复', css('.model-visibility-invalid-repair'));
      await ready(`[data-model-id="${retiredMember}"]`);
      await run.match(`!document.querySelector('[data-unadmitted-model-id="${retiredMember}"]')`, '失效模型已进入正式列表');
    } finally {
      await credentials.update('model-endpoints', new Map([[providerCredentialId, undefined]]));
    }
  });

  await check('存储读取失败与重试', async () => {
    // 在独立 Renderer 内只拒绝首次读取，重试通过正式本机 Host 读取实际存储分类。
    await run.evaluate(`(() => {
      const fetch = window.fetch;
      window.fetch = function(input, init) {
        const url = new URL(input instanceof Request ? input.url : input, location.href);
        if (url.pathname !== '/api/v1/storage-space/overview') return fetch.call(this, input, init);
        window.fetch = fetch;
        return Promise.reject(new Error('probe storage state fixture'));
      };
    })()`);
    await click('首次读取存储空间失败', tab('storage-space'));
    await ready('[role="tabpanel"] .settings-state-action button');
    await click('重试读取真实存储空间', { name: '刷新', role: 'button' });
    await ready('.storage-space-summary-total');
    await run.checkpoint('存储空间重试恢复');
  });

  await check('调低权限的嵌套确认', async () => {
    await click('查看合成对话的命令权限', tab('command-permission'));
    const readonly = (await run.scene()).entries.find(entry => entry.at && entry.role === 'radio' && entry.name.startsWith('只读'));
    await click('打开调低单独权限的确认层', { entry: readonly });
    await run.match('Boolean(document.querySelector("[role=alertdialog]")?.innerText.includes("单独设置的权限档位"))', '调低权限确认出现');
    await press('退出调低权限的确认层', 'Escape');
  });

  await check('外部 Agent 信息重试', async () => {
    await run.evaluate(`(async () => {
      const { agentSkillSetupGateway } = await import('/apps/renderer/domains/settings/features/agent-skill-setup/infrastructure/agentSkillSetupGateway.ts');
      const read = agentSkillSetupGateway.read.bind(agentSkillSetupGateway);
      agentSkillSetupGateway.read = () => {
        agentSkillSetupGateway.read = read;
        return Promise.reject(new Error('probe agent setup read fixture'));
      };
    })()`);
    await click('首次读取外部 Agent 信息失败', tab('external-agents'));
    await ready('[role="tabpanel"] .settings-state-action button');
    await click('重试读取隔离外部 Agent 信息', css('[role="tabpanel"] .settings-state-action button'));
    await ready('[data-testid="agent-skill-copy-prompt"]');
  });

  await check('控件状态与设置遮罩', async () => {
    await click('打开设置控件示例', tab('kit-gallery'));
    await click('切换模拟忙碌态', { name: '模拟忙碌态', role: 'checkbox' });
    await click('还原模拟忙碌态', { name: '模拟忙碌态', role: 'checkbox' });
    const point = await run.evaluate(`(() => {
      const overlay = document.querySelector('.settings-modal-overlay');
      return [[20,20],[innerWidth-20,20],[20,innerHeight-20]].find(([x,y]) => document.elementFromPoint(x,y) === overlay);
    })()`);
    await click('用遮罩关闭设置', { point });
  });
}
