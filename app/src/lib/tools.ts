/** 学习工具集合的工具注册表。
 * 底部工具切换栏按此列表渲染（仅在工具主界面显示）。新增工具时：新增主界面视图、在这里加一项（id/name/icon），并在 App.vue 的 View/挂载分支中接入。 */
export interface ToolMeta {
  id: string
  name: string
  icon: string
}

export const TOOLS: ToolMeta[] = [
  { id: 'pomodoro', name: '番茄钟', icon: '🍅' },
  { id: 'poetry', name: '古诗文', icon: '📜' },
]
