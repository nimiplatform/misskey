import React, { useState } from 'react';
import { CheckCircle2, Download, FileJson, FileText, Upload, X } from 'lucide-react';

interface PortabilityModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onExportJson: () => void;
  readonly onExportMarkdown: () => void;
  readonly onImportContent: (raw: string, format: 'json' | 'markdown') => string;
}

export function PortabilityModal({
  open,
  onClose,
  onExportJson,
  onExportMarkdown,
  onImportContent,
}: PortabilityModalProps) {
  const [format, setFormat] = useState<'json' | 'markdown'>('json');
  const [pasteText, setPasteText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const handleImportText = () => {
    if (!pasteText.trim()) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const msg = onImportContent(pasteText, format);
      setStatusMsg(msg);
      setPasteText('');
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Failed to parse archive.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const detected: 'json' | 'markdown' = file.name.toLowerCase().endsWith('.md')
      ? 'markdown'
      : 'json';
    setFormat(detected);
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      setErrorMsg(null);
      setStatusMsg(null);
      try {
        const msg = onImportContent(content, detected);
        setStatusMsg(msg);
      } catch (error) {
        setErrorMsg(
          error instanceof Error ? error.message : 'Unable to import selected file.',
        );
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(10, 14, 9, 0.56)', backdropFilter: 'blur(6px)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Offline Archive & Portability"
    >
      <div
        className="mk-glass-card w-full max-w-xl rounded-3xl p-5 space-y-4"
        style={{ backgroundColor: 'var(--mk-panel-solid)', boxShadow: 'var(--mk-shadow-float)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Offline Archive &amp; Portability</h2>
            <p className="text-xs" style={{ color: 'var(--mk-fg-muted)' }}>
              Export or restore your local notes, Antennas, and Clips as ActivityPub JSON or Markdown.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close archive dialog"
            className="mk-btn-subtle rounded-xl p-1.5 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Export buttons */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => {
              onExportJson();
              setStatusMsg('Exported ActivityPub-compatible JSON archive.');
            }}
            className="mk-btn-subtle flex items-center gap-3 rounded-2xl p-3 text-left cursor-pointer"
          >
            <FileJson className="h-5 w-5 shrink-0" style={{ color: 'var(--mk-accent-deep)' }} />
            <div className="min-w-0">
              <div className="text-xs font-bold">Export ActivityPub JSON</div>
              <div className="text-[11px]" style={{ color: 'var(--mk-fg-muted)' }}>
                OrderedCollection + Antennas &amp; Clips
              </div>
            </div>
            <Download className="ml-auto h-4 w-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => {
              onExportMarkdown();
              setStatusMsg('Exported Markdown archive.');
            }}
            className="mk-btn-subtle flex items-center gap-3 rounded-2xl p-3 text-left cursor-pointer"
          >
            <FileText className="h-5 w-5 shrink-0" style={{ color: 'var(--mk-mint)' }} />
            <div className="min-w-0">
              <div className="text-xs font-bold">Export Markdown Archive</div>
              <div className="text-[11px]" style={{ color: 'var(--mk-fg-muted)' }}>
                Portable human-readable notes log
              </div>
            </div>
            <Download className="ml-auto h-4 w-4 shrink-0" />
          </button>
        </div>

        {/* Import section */}
        <div
          className="space-y-3 rounded-2xl p-3.5"
          style={{
            backgroundColor: 'var(--mk-panel-subtle)',
            border: '1px solid var(--mk-divider)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFormat('json')}
                className="rounded-xl px-3 py-1 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor:
                    format === 'json' ? 'var(--mk-accent)' : 'var(--mk-panel-solid)',
                  color: format === 'json' ? 'var(--mk-fg-on-accent)' : 'var(--mk-fg)',
                }}
              >
                ActivityPub JSON
              </button>
              <button
                type="button"
                onClick={() => setFormat('markdown')}
                className="rounded-xl px-3 py-1 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor:
                    format === 'markdown' ? 'var(--mk-accent)' : 'var(--mk-panel-solid)',
                  color:
                    format === 'markdown' ? 'var(--mk-fg-on-accent)' : 'var(--mk-fg)',
                }}
              >
                Markdown Archive
              </button>
            </div>

            <label className="mk-btn-subtle inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold cursor-pointer">
              <Upload className="h-3.5 w-3.5" />
              Choose File
              <input
                type="file"
                accept=".json,.md,.txt"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={5}
            placeholder={
              format === 'json'
                ? 'Paste an ActivityPub OrderedCollection or Misskey Studio JSON export...'
                : 'Paste a Misskey Markdown archive (--- separated sections)...'
            }
            aria-label="Paste archive content"
            className="mk-input w-full rounded-xl p-2.5 font-mono text-xs"
          />

          <div className="flex justify-end">
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={handleImportText}
              className="mk-btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              Import Pasted Archive
            </button>
          </div>
        </div>

        {statusMsg && (
          <div
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor: 'var(--mk-mint-soft)',
              color: 'var(--mk-mint)',
            }}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            className="rounded-xl px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor: 'rgba(221, 46, 68, 0.14)',
              color: 'var(--mk-love)',
            }}
          >
            {errorMsg}
          </div>
        )}
      </div>
    </div>
  );
}
