import React from 'react';
import { Loader2, WifiOff } from 'lucide-react';
import { startEventStream, useWebState } from '../lib/bridge';
import './web.css';

// Quiet floating pill shown ONLY in web mode when the live event stream disconnects and reconnects.
export default function WebStatus() {
  const { mode, authenticated, sseStatus } = useWebState();
  if (mode !== 'web' || !authenticated || sseStatus !== 'reconnecting') return null;
  return (
    <div className="web-conn-pill" role="status" data-testid="web-reconnecting">
      <WifiOff size={13} />
      <span>Reconnecting to Switchboard…</span>
      <Loader2 size={12} className="spin" />
      <button type="button" onClick={() => startEventStream()}>Retry</button>
    </div>
  );
}
