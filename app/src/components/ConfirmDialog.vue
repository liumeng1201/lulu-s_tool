<script setup lang="ts">
import { ref } from 'vue'
import { useModalFocus } from '../lib/useModalFocus'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    message?: string
    confirmText?: string
    cancelText?: string
    danger?: boolean
    confirmDisabled?: boolean
  }>(),
  { message: '', confirmText: '确定', cancelText: '取消', danger: false, confirmDisabled: false }
)
const emit = defineEmits<{ (e: 'confirm'): void; (e: 'cancel'): void }>()

const dlgRef = ref<HTMLElement | null>(null)
const cancelBtnRef = ref<HTMLButtonElement | null>(null)
useModalFocus(
  () => props.open,
  dlgRef,
  cancelBtnRef,
  () => emit('cancel'),
)
</script>

<template>
  <Teleport to="body">
    <Transition name="fade">
      <div v-if="open" class="dlg-mask" @click.self="emit('cancel')">
        <Transition name="pop" appear>
          <div ref="dlgRef" class="dlg card" role="alertdialog" aria-modal="true" :aria-label="title">
            <div class="dlg-emoji" aria-hidden="true">
              <slot name="icon">🤔</slot>
            </div>
            <h3 class="dlg-title">{{ title }}</h3>
            <p v-if="message" class="dlg-msg">{{ message }}</p>
            <slot />
            <div class="dlg-actions">
              <button
                ref="cancelBtnRef"
                type="button"
                class="btn dlg-btn"
                :class="danger ? 'btn-soft' : 'btn-primary'"
                @click="emit('cancel')"
              >
                {{ cancelText }}
              </button>
              <button
                type="button"
                class="btn dlg-btn"
                :class="danger ? 'btn-danger' : 'btn-primary'"
                :disabled="confirmDisabled"
                @click="emit('confirm')"
              >
                {{ confirmText }}
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.dlg-mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(74, 54, 48, 0.45);
  backdrop-filter: blur(2px);
}

.dlg {
  width: 100%;
  max-width: 360px;
  padding: 26px 22px 22px;
  text-align: center;
}

.dlg-emoji {
  font-size: 46px;
  line-height: 1;
  margin-bottom: 10px;
}

.dlg-title {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 0.5px;
}

.dlg-msg {
  margin-top: 10px;
  font-size: 16px;
  line-height: 1.65;
  color: var(--ink-soft);
}

.dlg-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 22px;
}

.dlg-btn {
  padding: 0 10px;
  font-size: 17px;
  min-height: 54px;
}

.dlg-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn-danger {
  color: #fff;
  background: var(--danger);
  box-shadow: 0 5px 0 #c23a33;
}

.btn-danger:active {
  transform: translateY(4px);
  box-shadow: 0 1px 0 #c23a33;
}
</style>
