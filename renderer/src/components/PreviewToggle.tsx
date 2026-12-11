import React, { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import { api } from '../lib/api';
import { isElectron, isWeb } from '../lib/platform';
import './preview.css';

// In a preview window/tab, a thin banner across the top says the data is made up.
export function ensurePreviewBanner() {
  api.call<boolean>('app:isPreview').then((on) => {
    if (!on || document.querySelector('.preview-banner')) return;
    const bar = document.createElement('div');
    bar.className = 'preview-banner';
    bar.dataset.testid = 'preview-banner';
    bar.textContent = 'Preview · sample data';
    document.body.appendChild(bar);
  }).catch(() => {});
}

if (isElectron) ensurePreviewBanner();

// Opens a second Switchboard window (or browser tab in web mode) on sample data, leaving real data untouched.
export default function PreviewToggle() {
  const [preview, setPreview] = useState(false);
  const [opened, setOpened] = useState(false);
  useEffect(() => { api.call<boolean>('app:isPreview').then((v) => setPreview(!!v)).catch(() => {}); }, []);
  if (preview) return null;
  const open = () => {
    setOpened(true);
    api.call('preview:open')
      .then(() => { if (isWeb) setTimeout(() => setOpened(false), 1500); })
      .catch(() => setOpened(false));
  };
  return (
    <div className="preview-toggle" data-testid="preview-toggle">
      <div>
        <div className="preview-toggle-title">Preview with sample data</div>
        <div className="preview-toggle-sub">
          {isWeb
            ? 'Opens a separate browser tab with made-up clients, chats and bots. Your real data is not touched.'
            : 'Opens a separate window with made-up clients, chats and bots. Your real data is not touched.'}
        </div>
      </div>
      <button className="btn" onClick={open} disabled={opened}><Eye size={13} />{opened ? 'Opening…' : 'Open preview'}</button>
    </div>
  );
}
