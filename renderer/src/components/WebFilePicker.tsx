import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, Check, FileJson, Folder, FolderPlus, Loader2, X } from 'lucide-react';
import { api } from '../lib/api';
import { resolveServerPicker, useWebState } from '../lib/bridge';
import './web.css';

interface Entry { name: string; path: string; isDir: boolean }
interface BrowseResult {
  dir: string;
  parent: string | null;
  entries: Entry[];
  quick: { name: string; path: string }[];
  recent: { name: string; path: string; lastUsed: number }[];
  error: string | null;
}

// Server-side folder/file picker modal used in web mode wherever Electron opens a native dialog
// (New chat folder, Claude/Codex config directories, Dedicated folders, Granola cache file).
export default function WebFilePicker() {
  const picker = useWebState((s) => s.picker);
  const [data, setData] = useState<BrowseResult | null>(null);
  const [pathInput, setPathInput] = useState('');
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const load = async (dir?: string, hidden = showHidden) => {
    if (!picker) return;
    setLoading(true);
    setErr(null);
    setSelectedFile(null);
    try {
      const res = await api.call<BrowseResult>('folders:browse', dir || '', {
        files: picker.mode === 'file',
        ext: picker.ext,
        hidden,
      });
      setData(res);
      setPathInput(res.dir);
      if (res.error) setErr(res.error);
    } catch (e: any) {
      setErr(e?.message || 'Could not list directory');
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!picker) { setData(null); setCreating(false); setNewName(''); setErr(null); return; }
    setShowHidden(false);
    load(picker.startDir || '', false);
  }, [picker]);

  useEffect(() => {
    if (!picker) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') resolveServerPicker(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picker]);

  if (!picker) return null;

  const confirm = () => {
    if (picker.mode === 'file') {
      if (!selectedFile) return;
      resolveServerPicker(selectedFile);
      return;
    }
    const chosen = (pathInput.trim() || data?.dir || '').trim();
    if (!chosen) return;
    const name = chosen.split(/[\\/]/).filter(Boolean).pop() || chosen;
    resolveServerPicker({ path: chosen, name, lastUsed: Date.now() });
  };

  const makeFolder = async () => {
    if (!data || !newName.trim()) return;
    setErr(null);
    try {
      const created = await api.call<{ path: string; name: string }>('folders:mkdir', data.dir, newName.trim());
      setCreating(false);
      setNewName('');
      await load(created.path);
    } catch (e: any) {
      setErr(e?.message || 'Could not create folder');
    }
  };

  return createPortal(
    <div className="wfp-scrim" data-testid="web-file-picker" onMouseDown={(e) => { if (e.target === e.currentTarget) resolveServerPicker(null); }}>
      <div className="wfp" role="dialog" aria-label={picker.title}>
        <div className="wfp-head">
          <b>{picker.title}</b>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, color: 'var(--ink-3)', cursor: 'pointer' }}>
            <input type="checkbox" checked={showHidden} onChange={(e) => { setShowHidden(e.target.checked); load(data?.dir, e.target.checked); }} />
            Show hidden
          </label>
          <button className="icon-btn" aria-label="Close" onClick={() => resolveServerPicker(null)}><X size={15} /></button>
        </div>

        <form className="wfp-pathbar" onSubmit={(e) => { e.preventDefault(); load(pathInput); }}>
          <button type="button" className="icon-btn" title="Up one folder" disabled={!data?.parent || loading} onClick={() => data?.parent && load(data.parent)}>
            <ArrowUp size={14} />
          </button>
          <input
            data-testid="wfp-path-input"
            value={pathInput}
            onChange={(e) => setPathInput(e.target.value)}
            placeholder="/path/to/folder"
          />
          <button type="submit" className="btn" disabled={loading}>Go</button>
        </form>

        {data && (data.quick.length > 0 || data.recent.length > 0) && (
          <div className="wfp-quick">
            {data.quick.map((q) => (
              <button key={q.path} type="button" className={`wfp-chip ${data.dir === q.path ? 'on' : ''}`} onClick={() => load(q.path)}>{q.name}</button>
            ))}
            {data.recent.slice(0, 4).filter((r) => !data.quick.some((q) => q.path === r.path)).map((r) => (
              <button key={r.path} type="button" className={`wfp-chip ${data.dir === r.path ? 'on' : ''}`} onClick={() => load(r.path)} title={r.path}>{r.name}</button>
            ))}
          </div>
        )}

        <div className="wfp-list" data-testid="wfp-entries">
          {loading && <div className="wfp-empty"><Loader2 size={15} className="spin" /></div>}
          {!loading && err && <div className="wfp-empty" style={{ color: 'var(--red)' }}>{err}</div>}
          {!loading && data && data.entries.length === 0 && (
            <div className="wfp-empty">
              {picker.mode === 'file' ? 'No matching files or folders here.' : 'No subfolders here.'}
            </div>
          )}
          {!loading && data && data.entries.map((entry) => (
            <button
              key={entry.path}
              type="button"
              className={`wfp-row ${selectedFile === entry.path ? 'sel' : ''}`}
              data-testid="wfp-entry"
              onClick={() => {
                if (entry.isDir) load(entry.path);
                else setSelectedFile(entry.path);
              }}
              onDoubleClick={() => {
                if (!entry.isDir && picker.mode === 'file') resolveServerPicker(entry.path);
              }}
            >
              {entry.isDir ? <Folder size={14} color="var(--ink-2)" /> : <FileJson size={14} color="var(--ink-2)" />}
              <span>{entry.name}</span>
            </button>
          ))}
        </div>

        {creating && picker.mode === 'folder' && (
          <div className="wfp-mkdir">
            <input
              autoFocus
              data-testid="wfp-mkdir-input"
              placeholder="New folder name (e.g. .claude-2)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); makeFolder(); } if (e.key === 'Escape') setCreating(false); }}
            />
            <button type="button" className="btn primary" data-testid="wfp-mkdir-create" onClick={makeFolder} disabled={!newName.trim()}>Create</button>
            <button type="button" className="btn ghost" onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
          </div>
        )}

        <div className="wfp-foot">
          {picker.mode === 'folder' && !creating && (
            <button type="button" className="btn ghost" data-testid="wfp-mkdir-btn" onClick={() => setCreating(true)}>
              <FolderPlus size={13} />New folder
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={() => resolveServerPicker(null)}>Cancel</button>
          <button
            type="button"
            className="btn primary"
            data-testid="wfp-confirm"
            disabled={picker.mode === 'file' ? !selectedFile : !pathInput.trim()}
            onClick={confirm}
          >
            <Check size={13} />{picker.mode === 'file' ? 'Select file' : 'Select folder'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
