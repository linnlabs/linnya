import type {
  InferenceAuthProfile,
  LanguageInferenceRouteProfileId,
  ProviderImageGenerationRouteProfileId,
} from '@app/schemas/model-inference';
import type {
  ProviderKind,
  ProviderModelDiscoveryKind,
  ProviderModelDefinition,
  ProviderReleaseStatus,
  ProviderSetupField,
} from '../../../definitions/providerCatalog';
import type { ProviderModelRuntimeBinding } from '../../../definitions/providerRuntimeBinding';
import type { ProviderModelDiscoveryPolicy } from '../../../definitions/providerModelDiscoveryPolicy';

export interface ProviderAdmissionPolicy {
  readonly source_provider_id?: string;
  readonly provider_definition_id: string;
  /** 省略时与 provider_definition_id 相同，只用于单 connection 品牌。 */
  readonly provider_connection_definition_id?: string;
  readonly display_name: string;
  /** 省略时与 display_name 相同，只用于单 connection 品牌。 */
  readonly connection_display_name?: string;
  readonly connection_description?: string;
  readonly connection_badge?: string;
  readonly setup_help_url?: string;
  readonly kind: ProviderKind;
  readonly release_status: ProviderReleaseStatus;
  readonly setup_fields: readonly ProviderSetupField[];
  readonly model_discovery: ProviderModelDiscoveryKind;
  /** 列表协议是人工核对的接入事实，不能根据推理协议或上游 npm 字段推测。 */
  readonly online_model_discovery?: ProviderModelDiscoveryPolicy;
  /**
   * models.dev 不拥有的正式产品模型清单。
   *
   * 这里只接收已经过来源审计的窄投影，不能复制第三方运行时或请求 codec。
   */
  readonly bundled_models?: readonly ProviderModelDefinition[];
  readonly model_admission?: {
    /** 明确尚未通过当前 runtime 合同验收的模型；原因与解除条件留在对应 policy。 */
    readonly excluded_model_ids?: readonly string[];
    /** Agent Provider 首批目录可要求上游明确声明工具调用，避免混入 embedding/TTS 等模型。 */
    readonly requires_tool_call?: true;
    /** 混合协议目录的模型级 provider 覆盖必须经过显式 route 审查，不能继承默认协议。 */
    readonly requires_provider_override_review?: true;
    /**
     * 人工核对过、等同默认 route 的上游 api 路径。上游开始给每个模型标注协议路径后，
     * 只写了这些路径、没有 npm/shape 的覆盖不改变协议，按默认 route 接纳；带 npm 的仍要逐个审查。
     */
    readonly default_route_override_api_urls?: readonly string[];
  };
  /**
   * 该 connection 的生图模型走哪条官方 package route。生图模型与对话模型共用同一份 Key 和 base URL，
   * 模型名单来自 models.dev 的输出模态（含 image），不在这里维护模型表。
   */
  readonly image_generation?: {
    readonly route_profile_id: ProviderImageGenerationRouteProfileId;
    /**
     * 官方 package 只接受的模型 ID 前缀，是协议限制而不是猜测：
     * `@ai-sdk/google` 的生图入口只支持 `gemini-` 模型，同样输出图片的 Deep Research 不是生图模型。
     */
    readonly model_id_prefix?: string;
  };
  readonly runtime_binding?: {
    readonly endpoint_id: string;
    readonly default_base_url: string;
    readonly auth_profile: InferenceAuthProfile;
    readonly default_route_profile_id: LanguageInferenceRouteProfileId;
    readonly supported_route_profile_ids: readonly LanguageInferenceRouteProfileId[];
    readonly model_route_bindings?: readonly ProviderModelRuntimeBinding[];
  };
  /** 仅供生成资产 diff 和来源审计，不参与运行时选路。 */
  readonly source_catalog_observation?: {
    readonly package_name: string;
    readonly api_url?: string;
  };
}
