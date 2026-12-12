/**
 * @file apps/renderer/shared/ipc/todoGateway.ts
 * @description Todo 功能的 IPC 网关（Renderer 侧）。
 *
 * 该模块是 Renderer 与主进程之间 Todo 通道的唯一入口，所有 `todo:*` 调用都在这里
 * 用共享 IPC 客户端校验主进程回执，避免后端返回形状变化时界面把坏数据当成功。
 */

import type { OperationResult } from '@app/schemas';
import { z, type ZodType } from 'zod';
import type { Todo as FrontendTodo } from '../../domains/workspace/features/todo/types';
import { createPreloadOperationClient } from './createIpcClient';

// 后端 TodoService.Todo 的数据库原始记录。字段与后端类型逐项对应：
// 这里只校验主进程实际会返回的形状，不额外收紧或放宽可空性。
const todo = z.looseObject({
  id: z.string(),
  project_id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(['scheduled', 'todo', 'completed']),
  priority: z.enum(['high', 'medium', 'low']).nullable(),
  custom_tags_json: z.string().nullable(), // 数据库里是 JSON 字符串，由界面自行解析
  due_date: z.string().nullable(),
  due_time: z.string().nullable(),
  created_at: z.number(),
  updated_at: z.number(),
  deleted_at: z.number().nullable(),
});
const todoWithProject = todo.extend({ project_name: z.string().nullable() });

// 用已知字段的形状取类型，避免 looseObject 的索引签名进入界面类型。
export type BackendTodo = z.infer<z.ZodObject<typeof todo.shape>>;
export type BackendTodoWithProject = z.infer<z.ZodObject<typeof todoWithProject.shape>>;

// 新建待办的载荷，对应后端 `NewTodoPayload`。
export type NewTodoPayload = {
  projectId: string;
} & Omit<FrontendTodo, 'id'>;

// 更新待办的载荷，对应后端 `UpdateTodoPayload`。
export type UpdateTodoPayload = Partial<Omit<FrontendTodo, 'id'>>;

/**
 * Todo IPC 网关接口。
 * 方法名对应 `src/electron-main/ipc/handlers/todo/todo-ipc.ts` 注册的处理器。
 */
export interface ITodoGateway {
  'get-for-project'(projectId: string): Promise<OperationResult<BackendTodo[]>>;
  'get-overview'(limit?: number): Promise<OperationResult<BackendTodoWithProject[]>>;
  'add'(payload: NewTodoPayload): Promise<OperationResult<BackendTodo>>;
  'update'(args: { todoId: string; updates: UpdateTodoPayload }): Promise<OperationResult<BackendTodo>>;
  'delete'(todoId: string): Promise<OperationResult<{ changes: number }>>;
}

const invoke = createPreloadOperationClient('TodoGateway', 'todo');

function operation<K extends keyof ITodoGateway, Data>(channel: K, data: ZodType<Data>) {
  return invoke<Parameters<ITodoGateway[K]>, Data>(channel, data);
}

const getOverview = operation('get-overview', z.array(todoWithProject));

export const todoGateway: ITodoGateway = {
  'get-for-project': operation('get-for-project', z.array(todo)),
  // 旧接口默认取 50 条，保持调用方的既有行为。
  'get-overview': (limit = 50) => getOverview(limit),
  add: operation('add', todo),
  update: operation('update', todo),
  delete: operation('delete', z.looseObject({ changes: z.number() })),
};
