<template>
  <section class="page poetry">
    <div class="soon card">
      <div class="soon-icon" aria-hidden="true">📜</div>
      <h2>古诗文</h2>
      <p>古诗词背诵功能正在准备中<br />很快就能和你见面啦～</p>
    </div>
  </section>
</template>

<style scoped>
.poetry {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-bottom: 12px;
}

.soon {
  width: 100%;
  padding: clamp(26px, 6dvh, 44px) 22px;
  text-align: center;
}

.soon-icon {
  font-size: clamp(42px, 8dvh, 60px);
  line-height: 1;
}

.soon h2 {
  margin-top: clamp(8px, 1.6dvh, 14px);
  font-size: clamp(20px, 3dvh, 24px);
  font-weight: 800;
  letter-spacing: 0.5px;
}

.soon p {
  margin-top: 8px;
  font-size: clamp(13px, 1.9dvh, 15px);
  color: var(--ink-soft);
  line-height: 1.6;
}
</style>
