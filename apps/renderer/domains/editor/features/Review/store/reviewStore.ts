import { defineStore } from 'pinia';
import { createBuiltinReviewAgents } from '../functions/reviewAgentPresentation';
import { IDLE_REVIEW_PROGRESS } from '../definitions/reviewProgress';
import type { ReviewAgent, CustomReviewAgent } from '../definitions/reviewAgent';
import type { ReviewState } from '../definitions/reviewState';
import {
  mergeCustomReviewAgents,
  projectReviewAgentSelection,
} from '../functions/reviewAgentState';

export const useReviewStore = defineStore('review', {
  state: (): ReviewState => ({
    // 审阅流程状态：idle（选角色）、creating_agent（建/改角色）、processing（进行中）
    status: 'idle',

    // 所有可用角色（预置 + 用户自定义）
    availableAgents: createBuiltinReviewAgents(),

    // 当前选中的角色 ID 列表 (最多 3 个)
    activeAgentIds: [],

    /**
     * 当前一次审阅运行的 ID：
     * - 由前端生成，用于后端写入 annotation.meta.reviewRunId
     * - 跑完后只按本次运行编号判断有没有新增评论
     */
    currentReviewRunId: null,

    /**
     * 当前正在编辑的自定义角色 ID：
     * - null：表示“新建自定义角色”
     * - string：表示“编辑已有自定义角色”
     *
     * 之所以放在 store：`ReviewSidebar.vue` 通过 status 切换视图，
     * 子视图之间不直接传参，避免低内聚高耦合。
     */
    editingAgentId: null as string | null,

    // 审阅背景
    reviewBackground: '',

    // 审阅目标
    reviewGoal: '',

    // 进度状态
    progress: 0,
    progressState: IDLE_REVIEW_PROGRESS,

    // 上一次审阅正常跑完且没有产生任何新评论时在选角色页给出页内说明
    hasEmptyResult: false,
  }),

  getters: {
    // 获取当前选中的完整 Agent 对象
    selectedAgents(state): ReviewAgent[] {
      return state.activeAgentIds
        .map(id => state.availableAgents.find(a => a.id === id))
        .filter((a): a is ReviewAgent => !!a);
    },

    // 剩余可选的 Agent（用于下拉框展示）
    selectableAgents(state): ReviewAgent[] {
      return state.availableAgents.filter(a => !state.activeAgentIds.includes(a.id));
    },
  },

  actions: {
    appendCustomAgent(agent: CustomReviewAgent) {
      this.availableAgents.push(agent);
    },
    updateCustomAgentFields(target: CustomReviewAgent, next: CustomReviewAgent) {
      target.name = next.name;
      target.systemPrompt = next.systemPrompt;
      target.knowledge = next.knowledge;
    },
    replaceCustomAgents(agents: CustomReviewAgent[]) {
      this.availableAgents = mergeCustomReviewAgents(this.availableAgents, agents);
    },
    beginReview(runId: string) {
      this.status = 'processing';
      this.progress = 0;
      this.progressState = { phase: 'preparing' };
      this.currentReviewRunId = runId;
      this.hasEmptyResult = false;
    },
    reviewChunk(agentId: string, chunkIndex: number, totalChunks: number) {
      this.progressState = { phase: 'reviewingChunk', agentId, chunkIndex, totalChunks };
    },
    setProgress(progress: number) {
      this.progress = progress;
    },

    /**
     * 进入“新建自定义角色”流程
     */
    beginCreateCustomAgent() {
      this.editingAgentId = null;
      this.status = 'creating_agent';
    },

    /**
     * 进入“编辑自定义角色”流程
     */
    beginEditCustomAgent(agentId: string) {
      this.editingAgentId = agentId;
      this.status = 'creating_agent';
    },

    /**
     * 退出角色编辑器（回到主配置页）
     */
    exitAgentEditor() {
      this.status = 'idle';
      this.editingAgentId = null;
    },

    // 选中角色
    selectAgent(agentId: string) {
      const next = projectReviewAgentSelection(this.activeAgentIds, agentId);
      const changed = next.length !== this.activeAgentIds.length
        || next.some((id, index) => id !== this.activeAgentIds[index]);
      this.activeAgentIds = next;
      if (changed) {
        this.hasEmptyResult = false;
      }
    },

    // 移除已选角色
    removeAgent(agentId: string) {
      const index = this.activeAgentIds.indexOf(agentId);
      if (index !== -1) {
        this.activeAgentIds.splice(index, 1);
        this.hasEmptyResult = false;
      }
    },

    setReviewBackground(value: string) {
      this.reviewBackground = value;
    },

    setReviewGoal(value: string) {
      this.reviewGoal = value;
    },

    resetReview(options?: { readonly emptyResult?: boolean }) {
      this.status = 'idle';
      this.progress = 0;
      this.progressState = IDLE_REVIEW_PROGRESS;
      this.currentReviewRunId = null;
      this.hasEmptyResult = options?.emptyResult ?? false;
    },
  },
});
