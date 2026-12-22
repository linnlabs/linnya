import type { AgentInvocationRequest } from '@linnlabs/linnkit/ports';
import type { LinnyaToolSchemaContext } from 'src/tools/types';
import { CallableAgentsSchema } from '../../../context/agent/schemas';

/**
 * 在 Host port 边界验证 Linnya 的产品请求扩展，并只向 concrete tools 暴露
 * 动态 Schema 真正需要的字段。完整 query/history 不得进入工具 Schema 上下文。
 */
export function deriveLinnyaToolSchemaContext(
  invocation: AgentInvocationRequest
): LinnyaToolSchemaContext {
  const candidate =
    'imageGenerationModelId' in invocation ? invocation.imageGenerationModelId : undefined;
  const caller = 'callerAgentId' in invocation ? invocation.callerAgentId : undefined;
  const allowed = 'allowedSubagentTypes' in invocation ? invocation.allowedSubagentTypes : undefined;
  const callable = 'callableAgents' in invocation ? invocation.callableAgents : undefined;
  const parsedCallable = CallableAgentsSchema.safeParse(callable);
  return {
    ...(Array.isArray(allowed) && allowed.every((item: unknown) => typeof item === 'string')
      ? { allowedSubagentTypes: allowed.filter((item: unknown): item is string => typeof item === 'string') } : {}),
    ...(parsedCallable.success ? { callableAgents: parsedCallable.data } : {}),
    ...(typeof candidate === 'string' && candidate.trim().length > 0
      ? { imageGenerationModelId: candidate.trim() }
      : {}),
    ...(typeof caller === 'string' && caller.length > 0 ? { callerAgentId: caller } : {}),
  };
}
