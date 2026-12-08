import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { PwaUpdatePrompt } from './components/pwa/PwaUpdatePrompt'
import { PwaInstallPrompt } from './components/pwa/PwaInstallPrompt'
import { BrowserRouter } from 'react-router-dom'

createRoot(document.getElementById('root')!).render(  
  <StrictMode>
    <BrowserRouter>
      <App />
      <PwaUpdatePrompt />
      <PwaInstallPrompt />
    </BrowserRouter>
  </StrictMode>,
)
