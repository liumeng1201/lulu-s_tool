import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import { initSwUpdate } from './lib/swUpdate'

createApp(App).mount('#app')
initSwUpdate()
