<template>
  <section class="template-list">
    <header class="template-list-header">
      <h2 class="template-list-title">
        {{ message('slides.templates.title') }}
      </h2>
      <span class="template-list-count">{{ templates.length }}</span>
    </header>

    <SlidesStatusState
      v-if="loading"
      :title="message('slides.templates.loading')"
      tone="loading"
    />
    <SlidesStatusState
      v-else-if="error"
      :title="error"
      :action-label="message('slides.templates.retry')"
      tone="error"
      @action="loadTemplates"
    />
    <SlidesStatusState
      v-else-if="templates.length === 0"
      :title="message('slides.templates.empty')"
      :description="message('slides.templates.emptyDescription')"
    />

    <div
      v-else
      class="template-grid"
    >
      <article
        v-for="template in templates"
        :key="template.id"
        class="template-card"
      >
        <div class="template-card-icon">
          <DocumentIcon class="template-card-icon-svg" />
        </div>
        <div class="template-card-body">
          <p class="template-card-title">
            {{ template.name }}
          </p>
          <p
            v-if="template.description"
            class="template-card-description"
          >
            {{ template.description }}
          </p>
          <p class="template-card-meta">
            {{ message('slides.templates.meta', { date: formatDate(template.createdAt), count: template.usageCount }) }}
          </p>
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import type { TemplateSummary } from '../../types/api';
import { slidesApi } from '../../services/slidesApi';
import SlidesStatusState from '../shared/SlidesStatusState.vue';
import { DocumentIcon } from '@linnya/renderer-ui/icons';
import { useLocalization, type MessageParams } from '@app/localization';
import { TEMPLATE_LIST_FALLBACKS } from '../definitions/templateListMessages';

const localization = useLocalization();
const message = (key: keyof typeof TEMPLATE_LIST_FALLBACKS, params?: MessageParams): string =>
  localization.message(key, TEMPLATE_LIST_FALLBACKS[key], params);

const templates = ref<TemplateSummary[]>([]);
const loading = ref(false);
const error = ref<string | null>(null);

async function loadTemplates() {
  loading.value = true;
  error.value = null;

  try {
    templates.value = await slidesApi.listTemplates();
  } catch (cause) {
    console.error('[TemplateList] 模板加载失败:', cause);
    error.value = cause instanceof Error ? cause.message : message('slides.templates.loadFailed');
    templates.value = [];
  } finally {
    loading.value = false;
  }
}

function formatDate(timestamp: number): string {
  if (!timestamp) {
    return message('slides.templates.unknownTime');
  }

  return new Date(timestamp).toLocaleDateString(localization.currentLocale.value, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

onMounted(() => {
  loadTemplates();
});
</script>
