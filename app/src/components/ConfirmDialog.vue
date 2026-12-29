<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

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
let restoreFocusEl: HTMLElement | null = null

function focusables(): HTMLElement[] {
  if (!dlgRef.value) return []
  return Array.from(
    dlgRef.value.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => el.offsetParent !== null || el === document.activeElement)
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('cancel')
    return
  }
  if (e.key !== 'Tab') return
  const list = focusables()
  if (!list.length) {
    e.preventDefault()
    return
  }
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement as HTMLElement | null
  if (e.shiftKey) {
    if (!active || active === first || !dlgRef.value?.contains(active)) {
      e.preventDefault()
      last.focus()
    }
  } else if (!active || active === last || !dlgRef.value?.contains(active)) {
    e.preventDefault()
    first.focus()
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      restoreFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
      window.addEventListener('keydown', onKeydown, true)
      void nextTick(() => {
        cancelBtnRef.value?.focus()
      })
    } else {
      window.removeEventListener('keydown', onKeydown, true)
      const target = restoreFocusEl
      restoreFocusEl = null
      if (target && document.contains(target)) void nextTick(() => target.focus())
    }
  }
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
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
