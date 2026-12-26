import React, { useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { encodeStudioUrl, encodeZcodeUrl } from '../engine/sharing';
import type { StudioDocument } from '../engine/types';

interface ShareModalProps {
  doc: StudioDocument;
  compiledCode: string;
  onClose: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({ doc, compiledCode, onClose }) => {
  const [copied, setCopied] = useState<'studio' | 'zcode' | 'januschka' | null>(null);

  const origin =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'http://localhost:5173/';

  const urls = useMemo(() => {
    const studioUrl = encodeStudioUrl(doc, origin);
    const zcodeLocal = encodeZcodeUrl(compiledCode, origin);
    const januschkaUrl = encodeZcodeUrl(compiledCode, 'https://www.januschka.com/jxl-art/');
    return { studioUrl, zcodeLocal, januschkaUrl };
  }, [compiledCode, doc, origin]);

  const copy = async (key: 'studio' | 'zcode' | 'januschka', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Share Artwork Link</h2>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close">
            <X size={15} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 4, color: '#a78bfa' }}>
              Full Visual Rule Studio Link (?studio=)
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Preserves reusable functions, loops, palette maps, causal loops, splines, and extra layers.
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="studio-input" style={{ flex: 1 }} readOnly value={urls.studioUrl} />
              <button className="btn btn-primary" onClick={() => copy('studio', urls.studioUrl)}>
                {copied === 'studio' ? <Check size={13} /> : <Copy size={13} />}
                {copied === 'studio' ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>

          <div>
            <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 4, color: '#38bdf8' }}>
              Portable Raw Tree Link (?zcode=)
            </div>
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 6 }}>
              Deflated base64url of the compiled <code>jxl_from_tree</code> code — compatible with
              both this studio and januschka.com/jxl-art/.
            </div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
              <input className="studio-input" style={{ flex: 1 }} readOnly value={urls.zcodeLocal} />
              <button className="btn" onClick={() => copy('zcode', urls.zcodeLocal)}>
                {copied === 'zcode' ? <Check size={13} /> : <Copy size={13} />}
                {copied === 'zcode' ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="btn btn-sm" onClick={() => copy('januschka', urls.januschkaUrl)}>
                {copied === 'januschka' ? <Check size={12} /> : <Copy size={12} />}
                Copy januschka.com/jxl-art/ link
              </button>
              <a
                className="btn btn-sm"
                href={urls.januschkaUrl}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <ExternalLink size={12} />
                Open externally
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
