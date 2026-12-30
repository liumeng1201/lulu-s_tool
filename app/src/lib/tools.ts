/** 学习工具集合的工具注册表。
 * 底部工具切换栏按此列表渲染；新增工具时：新增视图组件、在这里加一项（id/name/icon），并在 App.vue 挂载对应视图。 */
export interface ToolMeta {
  id: string
  name: string
  icon: string
}

export const TOOLS: ToolMeta[] = [
  { id: 'pomodoro', name: '番茄钟', icon: '🍅' },
  { id: 'poetry', name: '古诗文', icon: '📜' },
]
