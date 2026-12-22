/**
 * 经正式接入接口登记或更新一个自定义模型的 Renderer 表达式。
 * 不直接改模型目录：校验、凭据保存和目录刷新都走产品自己的链路。
 */
export function customModelExpression(model, { update = false } = {}) {
  return `(async () => {
    const { port, token } = await window.electronAPI.invoke('api:get-port');
    const response = await fetch('http://127.0.0.1:' + port + '/api/v1/custom-api-onboarding/${update ? 'providers' : 'models'}', {
      method: '${update ? 'PUT' : 'POST'}', headers: { 'content-type': 'application/json', 'x-api-token': token }, body: ${JSON.stringify(JSON.stringify(model))},
    });
    if (!response.ok) throw new Error('注册合成模型失败 ' + response.status);
  })()`;
}
