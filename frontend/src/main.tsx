import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import LoginGate from './components/LoginGate'
import { ToastProvider } from './components/Toast'
import { ConfirmProvider } from './components/ConfirmDialog'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <ConfirmProvider>
        <LoginGate>
          <App />
        </LoginGate>
      </ConfirmProvider>
    </ToastProvider>
  </React.StrictMode>,
)
