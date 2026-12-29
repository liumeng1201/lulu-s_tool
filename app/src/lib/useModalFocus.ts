import { nextTick, onBeforeUnmount, watch, type Ref } from 'vue'

/** 模态焦点管理：打开时聚焦初始元素、Tab 循环锁定在模态内、Esc 触发 onCancel、关闭/卸载后恢复触发元素焦点 */
export function useModalFocus(
  isOpen: () => boolean,
  root: Ref<HTMLElement | null>,
  initial: Ref<HTMLElement | null>,
  onCancel: () => void,
): void {
  let restoreFocusEl: HTMLElement | null = null

  function focusables(): HTMLElement[] {
    if (!root.value) return []
    return Array.from(
      root.value.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement)
  }

  function onKeydown(e: KeyboardEvent): void {
    if (!isOpen()) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onCancel()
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
      if (!active || active === first || !root.value?.contains(active)) {
        e.preventDefault()
        last.focus()
      }
    } else if (!active || active === last || !root.value?.contains(active)) {
      e.preventDefault()
      first.focus()
    }
  }

  function restore(): void {
    const target = restoreFocusEl
    restoreFocusEl = null
    if (target && document.contains(target)) void nextTick(() => target.focus())
  }

  watch(
    isOpen,
    (open) => {
      if (open) {
        restoreFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null
        window.addEventListener('keydown', onKeydown, true)
        void nextTick(() => initial.value?.focus())
      } else {
        window.removeEventListener('keydown', onKeydown, true)
        restore()
      }
    },
    { immediate: true },
  )

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown, true)
    restore()
  })
}
