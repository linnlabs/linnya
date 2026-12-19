import { z } from 'zod';
import { hostFileLocatorName, HostFileLocatorSchema } from '@app/schemas';
import type { WorkbenchRunStep } from '@app/schemas/workbench';
import type { WorkbenchExecutingCall } from '../definitions/workbenchPorts';

const MAX_TEXT = 80;

/**
 * 哪些工具的哪个参数可以当成“动作对象”显示。只列看得懂又不泄露内容的短对象：文档名、搜索词、网址的域名。
 * 没列出的工具（shell、写入的正文、插件工具等）只给工具名，命令原文与完整参数不离开 Host。
 */
const TARGETS: Readonly<Record<string, { readonly field: string; readonly read: (value: string) => string | null }>> = {
  read_file: { field: 'locator', read: readLocatorName },
  edit_file: { field: 'locator', read: readLocatorName },
  write_file: { field: 'locator', read: readLocatorName },
  grep: { field: 'pattern', read: value => value },
  web_search: { field: 'query', read: value => value },
  search_web: { field: 'query', read: value => value },
  image_search: { field: 'query', read: value => value },
  web_read: { field: 'url', read: readHost },
};

const ArgumentsSchema = z.record(z.string(), z.unknown());

/**
 * 只取最后一段名字：路径对不写代码的人没有意义，本机目录也不该出现在首页。
 * 模型会写出未转义的 `%` 等不合规地址，工具自己会拒绝它；这里不能因此让所有运行都读不出来。
 */
function readLocatorName(locator: string): string | null {
  if (locator.startsWith('file:')) return HostFileLocatorSchema.safeParse(locator).success ? hostFileLocatorName(locator) : null;
  const name = locator.split('/').filter(Boolean).pop();
  return name && !name.endsWith(':') ? name : null;
}

function readHost(url: string): string | null {
  return URL.canParse(url) ? new URL(url).host : null;
}

function clip(text: string | null): string | null {
  const line = text?.replace(/\s+/g, ' ').trim() ?? '';
  if (line === '') return null;
  return line.length > MAX_TEXT ? `${line.slice(0, MAX_TEXT - 1)}…` : line;
}

function readText(args: Record<string, unknown>, field: string): string | null {
  const value = args[field];
  return typeof value === 'string' ? value : null;
}

function readArguments(call: WorkbenchExecutingCall): Record<string, unknown> {
  // 参数由模型生成并已通过工具准入；个别工具允许空参数，存成空串。
  return call.argumentsJson === '' ? {} : ArgumentsSchema.parse(JSON.parse(call.argumentsJson));
}

/** Shell 的一句说明由模型填写，没填为 null。 */
export function readCallDescription(call: WorkbenchExecutingCall): string | null {
  return call.toolName === 'shell' ? clip(readText(readArguments(call), 'description')) : null;
}

/** 正在执行的工具里最后开始的那个。没有正在执行的工具（例如在等模型回答）时为 null，不拿做完的顶替。 */
export function projectRunStep(calls: readonly WorkbenchExecutingCall[]): WorkbenchRunStep | null {
  const call = calls[calls.length - 1];
  if (!call) return null;
  const target = TARGETS[call.toolName];
  const raw = target ? readText(readArguments(call), target.field) : null;
  return {
    tool_name: call.toolName,
    description: readCallDescription(call),
    target: target && raw !== null ? clip(target.read(raw)) : null,
    started_at: call.startedAt,
  };
}
