import { projectGateway } from '@/shared/ipc/projectGateway';
import type { ProjectTemplateEntry } from '../definitions/projectTemplate';

/**
 * 每次打开新建弹窗时读取一次：模板来自启用插件，插件随时可能被启停，不能缓存。
 * 模板只是可选的起点，读取失败时记日志并按“没有模板”处理，不能挡住新建空白项目。
 */
export async function loadProjectTemplates(): Promise<readonly ProjectTemplateEntry[]> {
  try {
    const result = await projectGateway.listTemplates();
    if (result.success) return result.data;
    console.error('[ProjectTemplates] 读取项目模板失败:', result.error);
  } catch (error) {
    console.error('[ProjectTemplates] 读取项目模板失败:', error);
  }
  return [];
}
