import './lib/bridge';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@xyflow/react/dist/style.css';
import './styles.css';
import App from './App';
import WebAuthGate from './components/WebAuthGate';

createRoot(document.getElementById('root')!).render(
  <WebAuthGate>
    <App />
  </WebAuthGate>,
);
