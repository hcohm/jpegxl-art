import React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Heart,
  HelpCircle,
  Keyboard,
  Layers,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';

interface AboutGuideModalProps {
  offlineReady: boolean;
  onClose: () => void;
}

const COMMUNITY_LINKS = [
  {
    title: 'Original JXL Art Gallery',
    url: 'https://jpegxl.info/art/',
    detail: 'Curated artworks & community showcase by Jon Sneyers, Luca Versari, Surma, and JXL Art artists.',
  },
  {
    title: 'About JXL Art (Technical Model)',
    url: 'https://jpegxl.info/art/#about-jxl-art',
    detail: 'How Modular prediction trees and zero residuals produce complete procedural images inside a JPEG XL decoder.',
  },
  {
    title: 'JPEG XL Discord (#jxl-art)',
    url: 'https://discord.gg/DqkQgDRTFu',
    detail: 'Community channel where artists share discoveries, tiny trees, and codec tricks.',
  },
  {
    title: "Helmut Januschka's JXL Art Playground",
    url: 'https://www.januschka.com/jxl-art/',
    detail: 'Live playground, rules reference, and inspiration for this studio’s ?zcode= sharing compatibility.',
  },
  {
    title: 'hjanuschka/jxl-art (Apache-2.0)',
    url: 'https://github.com/hjanuschka/jxl-art',
    detail: 'Open-source web editor and the prebuilt libjxl WebAssembly wrapper powering in-browser compilation.',
  },
  {
    title: 'JPEG XL Official Documentation',
    url: 'https://jpeg.org/jpegxl/documentation.html',
    detail: 'ISO/IEC 18181 overview covering Modular mode, transforms, splines, noise, and restoration filters.',
  },
  {
    title: 'libjxl Reference Implementation (BSD-3-Clause)',
    url: 'https://github.com/libjxl/libjxl',
    detail: 'Home of jxl_from_tree, Modular MA trees, WP adaptive prediction, RCT, Squeeze, and djxl.',
  },
];

const INSPIRATIONS = [
  'dtreeviz (Terence Parr) — tree histograms & branch visualization',
  'Bret Victor (Learnable Programming) — bi-directional live inspection & scrubbing',
  'Cellpond & Sandspiel Studio (Lu Wilson & Max Bittker) — visual spatial rule authoring',
  'tixy.land (Martin Kleppe) — immediate coordinate-driven pattern exploration',
  'The Book of Shaders (Patricio Gonzalez Vivo) — approachable mathematical visuals',
  'Cuttle & Desmos — parametric composition and interactive region splitting',
];

const SHORTCUTS = [
  { keys: 'Cmd / Ctrl + Z', desc: 'Undo last edit, drag, roll, or import' },
  { keys: 'Cmd / Ctrl + Shift + Z', desc: 'Redo (also Cmd / Ctrl + Y)' },
  { keys: '?', desc: 'Toggle this How It Works & Credits guide' },
  { keys: 'Drag Number Chip', desc: 'Scrub live (Shift = 10×, Alt = 0.1×, double-click to type)' },
  { keys: 'Shift + Click Canvas', desc: 'Append a control point to the first active spline' },
  { keys: 'Drop .jxl / .tree / .json', desc: 'Import or fit rules directly from any file' },
];

export const AboutGuideModal: React.FC<AboutGuideModalProps> = ({ offlineReady, onClose }) => {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel guide-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <HelpCircle size={19} style={{ color: 'var(--accent-true)' }} />
            <div>
              <h2>How JXL Art Visual Rule Studio Works</h2>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                Zero-residual JPEG XL prediction trees, visual rules, and credits
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`offline-pill ${offlineReady ? 'ready' : ''}`}>
              {offlineReady ? <CheckCircle2 size={12} /> : <WifiOff size={12} />}
              {offlineReady ? 'Offline Ready' : 'Online Mode'}
            </span>
            <button className="btn btn-icon" onClick={onClose} aria-label="Close guide">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="modal-body guide-body">
          <section className="guide-section">
            <h3>
              <Sparkles size={14} style={{ color: 'var(--accent-loop)' }} />
              What Is JXL Art?
            </h3>
            <p>
              In normal JPEG XL Modular compression, a Meta-Adaptive (MA) decision tree predicts
              each pixel from its causal neighbors (<code>W</code>, <code>N</code>, <code>NW</code>,{' '}
              <code>NE</code>, slopes, or coordinates) and stores only the small error residual.{' '}
              <strong>JXL Art</strong> sets all residuals to zero so the prediction tree{' '}
              <em>is</em> the artwork — compiling via <code>jxl_from_tree</code> into complete,
              valid <strong>33–300 byte</strong> <code>.jxl</code> files that decode cleanly in any
              JPEG XL viewer.
            </p>
          </section>

          <section className="guide-section">
            <h3>
              <Layers size={14} style={{ color: 'var(--accent-true)' }} />
              How This Visual Studio Works
            </h3>
            <div className="guide-feature-grid">
              <div className="guide-feature-card">
                <strong>Active Branch Pixel Masks</strong>
                <span>
                  Hover or pin any rule card to highlight the exact pixels entering that branch on
                  the canvas while dimming excluded regions.
                </span>
              </div>
              <div className="guide-feature-card">
                <strong>Inline Histograms &amp; 0% Dead Branches</strong>
                <span>
                  Drag threshold wedges directly across live property histograms. The Proportional
                  Rule Map immediately flags unreachable 0% branches.
                </span>
              </div>
              <div className="guide-feature-card">
                <strong>Pixel-to-Rule Causal Trace</strong>
                <span>
                  Click any pixel to pin its causal neighbor loupe (<code>W</code>, <code>N</code>,{' '}
                  <code>NW</code>, <code>NE</code>, <code>WGH</code>) and light up its root-to-leaf
                  rule path.
                </span>
              </div>
              <div className="guide-feature-card">
                <strong>Functions, Loops &amp; Recursion</strong>
                <span>
                  Build <code>paletteMap</code> ramps, <code>repeatLoop</code> patterns,{' '}
                  <code>causalLoop</code> feedback waves, and reusable named functions with bounded
                  recursion depth <code>1..5</code>.
                </span>
              </div>
              <div className="guide-feature-card">
                <strong>Draggable Spatial &amp; Spline Handles</strong>
                <span>
                  Drag <code>x</code>/<code>y</code> thresholds, <code>rangeBand</code> edges, and
                  Catmull-Rom <code>Spline</code> control points right over the artwork.
                </span>
              </div>
              <div className="guide-feature-card">
                <strong>Bounded Random &amp; Universal .jxl Import</strong>
                <span>
                  Roll safe variations (<code>5%–100%</code>) with Structure, Color, and Codec locks,
                  or drop any <code>.jxl</code>, <code>.tree</code>, or <code>.json</code> file to
                  restore or fit into editable rules.
                </span>
              </div>
            </div>
          </section>

          <section className="guide-section">
            <h3>
              <Keyboard size={14} style={{ color: 'var(--accent-causal)' }} />
              Shortcuts &amp; Offline PWA
            </h3>
            <div className="shortcut-grid">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="shortcut-row">
                  <kbd>{s.keys}</kbd>
                  <span>{s.desc}</span>
                </div>
              ))}
            </div>
            <p style={{ marginTop: 8, fontSize: 11.5, color: 'var(--text-muted)' }}>
              In production builds, a service worker precaches the app shell, JavaScript chunks, and
              the 2.27 MB <code>libjxl</code> WebAssembly binary so the studio — including shared{' '}
              <code>?zcode=</code> and <code>?studio=</code> links — continues working completely
              offline.
            </p>
          </section>

          <section className="guide-section">
            <h3>
              <Heart size={14} style={{ color: 'var(--accent-false)' }} />
              Credits, Origins &amp; Community
            </h3>
            <div className="credits-grid">
              {COMMUNITY_LINKS.map((item) => (
                <a
                  key={item.url}
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="credit-card"
                >
                  <div className="credit-card-title">
                    <span>{item.title}</span>
                    <ExternalLink size={12} />
                  </div>
                  <div className="credit-card-detail">{item.detail}</div>
                  <div className="credit-card-url">{item.url}</div>
                </a>
              ))}
            </div>
            <div className="inspirations-box">
              <div className="inspirations-title">Rule-Visualization Inspirations</div>
              <ul>
                {INSPIRATIONS.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
