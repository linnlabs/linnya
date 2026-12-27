/** 决策卡接口的轻量公开入口：应用启动时登记接口用它，不把决策卡组件和对话 Markdown 渲染器带进首屏。 */
export type { DecisionCardPort } from './definitions/decisionCardPort';
export { registerDecisionCardPort } from './registry/decisionCardPort';
export { decisionCardGateway } from './infrastructure/decisionCardGateway';
