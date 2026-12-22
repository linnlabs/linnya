import type { LayoutMessageKey } from '../definitions/layoutMessages';

/** 平台插件贡献的 Agent 选项 id；只由项目初始化入口选中，不进入输入框菜单。 */
export const PROJECT_PLANNING_AGENT_CHOICE_ID = 'project_planning';

export interface ProjectPlanningTarget {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}

export interface StartProjectPlanningConversationInput {
  readonly project: ProjectPlanningTarget;
  /** 共用项目导航，包含旧文档退出、项目投影、文件树加载和新草稿。返回 false 表示用户中途去了别处。 */
  readonly openProjectWorkspace: (projectId: string) => Promise<boolean>;
  readonly chooseAgent: (agentChoiceId: string) => Promise<unknown>;
  /**
   * 发出首条消息。返回值要等整轮回复结束才有（没发出去时为 false）；
   * 消息被对话接受时先调用 onAccepted。
   */
  readonly send: (
    text: string,
    projectMetadata: { id: string; name: string; description: string },
    onAccepted: () => void,
  ) => Promise<boolean>;
  readonly resolveInitialMessage: (
    key: LayoutMessageKey,
    params: Record<string, string>,
  ) => string;
}

/**
 * 在统一项目对话里开启项目初始化。
 *
 * Agent 身份写在会话上，后续每一轮都走同一 Agent；用户移除后回到默认 Agent。
 * 首条消息用户可见，提问框架由 Agent 的系统提示词负责。
 *
 * 返回规划是否开始：首条消息被接受即为 true，不等这一轮回复写完（那可能要几十秒，
 * 调用方拿它提示“开始规划”）；整轮结束仍没有被接受（例如没有可用模型），或用户中途去了别处，为 false。
 */
export async function startProjectPlanningConversation(
  input: StartProjectPlanningConversationInput,
): Promise<boolean> {
  const { project } = input;
  const description = project.description.trim();

  // 用户已去别处时不能继续，否则规划消息会发进当时正在看的对话。
  if (!await input.openProjectWorkspace(project.id)) return false;
  await input.chooseAgent(PROJECT_PLANNING_AGENT_CHOICE_ID);

  const text = description
    ? input.resolveInitialMessage('layout.projectPlanning.initialMessageWithDescription', {
        projectName: project.name,
        projectDescription: description,
      })
    : input.resolveInitialMessage('layout.projectPlanning.initialMessage', {
        projectName: project.name,
      });

  return new Promise<boolean>((resolve, reject) => {
    input.send(text, { id: project.id, name: project.name, description }, () => resolve(true)).then(resolve, reject);
  });
}
