<script setup lang="ts">
import { EVAL_OPTIONS } from '../lib/eval'

defineProps<{ modelValue: number | null }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: number): void }>()
</script>

<template>
  <div class="eval" role="radiogroup" aria-label="给自己今天的表现打个分">
    <button
      v-for="opt in EVAL_OPTIONS"
      :key="opt.score"
      type="button"
      class="eval-item"
      :class="{ on: modelValue === opt.score }"
      role="radio"
      :aria-checked="modelValue === opt.score"
      @click="emit('update:modelValue', opt.score)"
    >
      <span class="eval-emoji" aria-hidden="true">{{ opt.emoji }}</span>
      <span class="eval-label">{{ opt.label }}</span>
      <span v-if="modelValue === opt.score" class="eval-check" aria-hidden="true">✓</span>
    </button>
  </div>
</template>

<style scoped>
.eval {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  width: 100%;
}

.eval-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 12px 4px 10px;
  border-radius: 20px;
  background: #fffaf5;
  box-shadow: 0 0 0 2px var(--line) inset;
  transition: transform 0.12s ease, box-shadow 0.12s ease, background-color 0.12s ease;
}

.eval-item:active {
  transform: scale(0.95);
}

.eval-item.on {
  background: var(--tomato-soft);
  box-shadow: 0 0 0 3px var(--tomato) inset, 0 5px 0 #f3c9c0;
  transform: translateY(-2px);
}

.eval-emoji {
  font-size: 34px;
  line-height: 1.1;
}

.eval-label {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ink);
  white-space: nowrap;
}

.eval-check {
  position: absolute;
  top: -7px;
  right: -5px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--tomato);
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  line-height: 24px;
  text-align: center;
  box-shadow: 0 2px 6px rgba(223, 84, 71, 0.4);
}
</style>
