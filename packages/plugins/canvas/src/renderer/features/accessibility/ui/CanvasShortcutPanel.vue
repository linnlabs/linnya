<template>
  <Modal
    :is-visible="visible"
    :title="t('canvas.shortcuts.title')"
    width="720px"
    max-height="640px"
    @close="emit('close')"
  >
    <div class="canvas-shortcut-panel">
      <section v-for="section in sections" :key="section.title" class="canvas-shortcut-section">
        <h3 class="canvas-shortcut-heading">{{ section.title }}</h3>
        <dl class="canvas-shortcut-rows">
          <div v-for="row in section.rows" :key="row.label" class="canvas-shortcut-row">
            <dt>{{ row.label }}</dt>
            <dd>
              <template v-for="(caps, index) in row.chords" :key="index">
                <span v-if="index > 0" class="canvas-shortcut-or">/</span>
                <span class="canvas-shortcut-chord">
                  <kbd v-for="cap in caps" :key="cap" class="canvas-shortcut-cap">{{ cap }}</kbd>
                </span>
              </template>
            </dd>
          </div>
        </dl>
      </section>
    </div>
  </Modal>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { Modal } from '@linnya/renderer-ui';
import { canvasText as t } from '../../localization';
import { CANVAS_SHORTCUTS, CANVAS_SHORTCUT_SECTIONS } from '../definitions/canvasShortcutCatalog';
import { canvasShortcutCaps } from '../functions/formatCanvasShortcut';

/** 快捷键速查：行内容来自快捷键表，按平台画成键帽；打开时按当前语言现取文案。 */
const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ close: [] }>();
const sections = computed(() =>
  props.visible
    ? CANVAS_SHORTCUT_SECTIONS.map(section => ({
        title: t(section.title),
        rows: section.rows.map(row => ({
          label: t(row.label),
          chords: row.ids.flatMap(id =>
            CANVAS_SHORTCUTS[id].map(chord => canvasShortcutCaps(chord))
          ),
        })),
      }))
    : []
);
</script>
