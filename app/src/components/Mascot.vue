<script setup lang="ts">
withDefaults(defineProps<{ mood?: 'idle' | 'focus' | 'pause' | 'happy' | 'rest' }>(), {
  mood: 'idle'
})
</script>

<template>
  <svg class="mascot" viewBox="0 0 200 200" role="img" aria-label="番茄小人">
    <!-- 叶子与茎 -->
    <path d="M100 54 C 100 44 101 36 104 28" stroke="#3F9E6E" stroke-width="7" stroke-linecap="round" fill="none" />
    <path d="M97 56 C 80 38 58 36 44 48 C 62 58 82 60 97 56 Z" fill="#58C08A" />
    <path d="M103 56 C 120 38 142 36 156 48 C 138 58 118 60 103 56 Z" fill="#58C08A" />
    <!-- 身体 -->
    <ellipse cx="100" cy="116" rx="72" ry="64" fill="#FF6F61" />
    <path d="M50 94 C 56 76 70 64 88 60" stroke="#FF9E92" stroke-width="10" stroke-linecap="round" fill="none" opacity="0.85" />
    <!-- 腮红 -->
    <circle cx="58" cy="130" r="10" fill="#FFB3A8" />
    <circle cx="142" cy="130" r="10" fill="#FFB3A8" />

    <!-- 表情：idle -->
    <template v-if="mood === 'idle'">
      <circle cx="76" cy="112" r="7.5" fill="#4A3630" />
      <circle cx="124" cy="112" r="7.5" fill="#4A3630" />
      <circle cx="78.5" cy="109.5" r="2.4" fill="#fff" />
      <circle cx="126.5" cy="109.5" r="2.4" fill="#fff" />
      <path d="M86 128 Q100 142 114 128" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" fill="none" />
    </template>

    <!-- 表情：focus -->
    <template v-else-if="mood === 'focus'">
      <path d="M64 98 L84 104" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" />
      <path d="M136 98 L116 104" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" />
      <circle cx="76" cy="114" r="7.5" fill="#4A3630" />
      <circle cx="124" cy="114" r="7.5" fill="#4A3630" />
      <circle cx="78.5" cy="111.5" r="2.4" fill="#fff" />
      <circle cx="126.5" cy="111.5" r="2.4" fill="#fff" />
      <ellipse cx="100" cy="134" rx="6.5" ry="5.5" fill="#4A3630" />
    </template>

    <!-- 表情：pause / rest（闭眼） -->
    <template v-else-if="mood === 'pause' || mood === 'rest'">
      <path d="M66 112 Q76 120 86 112" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" fill="none" />
      <path d="M114 112 Q124 120 134 112" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" fill="none" />
      <path v-if="mood === 'pause'" d="M92 132 L108 132" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" />
      <path v-else d="M88 130 Q100 140 112 130" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" fill="none" />
    </template>

    <!-- 表情：happy -->
    <template v-else>
      <path d="M66 114 Q76 102 86 114" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" fill="none" />
      <path d="M114 114 Q124 102 134 114" stroke="#4A3630" stroke-width="5.5" stroke-linecap="round" fill="none" />
      <path d="M82 126 Q100 152 118 126 Z" fill="#7E3B33" />
      <path d="M92 140 Q100 147 108 140 Z" fill="#FF8E86" />
    </template>
  </svg>
</template>

<style scoped>
.mascot {
  display: block;
  width: 100%;
  height: auto;
}
</style>
