import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { PwaUpdatePrompt } from './components/pwa/PwaUpdatePrompt'
// Catches the browser's install offer before React mounts; marks app vs browser.
import './components/pwa/pwaInstall'
// Installed app: the launch screen stays until the sign-in check is done (AuthContext).
import './components/pwa/appSplash'
import { BrowserRouter } from 'react-router-dom'
import { syncStatusBar } from './services/theme'

// The phone's status bar takes the app's colours from the start (login included).
syncStatusBar()

createRoot(document.getElementById('root')!).render(  
  <StrictMode>
    <BrowserRouter>
      <App />
      <PwaUpdatePrompt />
    </BrowserRouter>
  </StrictMode>,
)
