# JXL Art — Visual Rule Studio

**Live Studio:** <https://hcohm.github.io/jpegxl-art/>

A browser-based, offline-capable visual studio for composing **JPEG XL Modular decision-tree artwork** (`jxl_from_tree`) and compiling it in real time into genuine, ultra-compact `.jxl` bitstreams via `libjxl` WebAssembly.

## What Is JXL Art?

In normal JPEG XL Modular compression, a Meta-Adaptive (MA) decision tree predicts each pixel from previously decoded causal neighbors (`W`, `N`, `NW`, `NE`, slopes, or coordinates) and encodes only the residual error. **JXL Art** sets all residuals to zero so the prediction tree itself *is* the procedural image — compiling via `jxl_from_tree` into valid **33–300 byte** `.jxl` files that decode natively in JPEG XL viewers.

## Features

- **Visual Rule Tree (12 node kinds):** Author `condition`, `leaf`, `colorSwatch`, `paletteMap`, `channelSplit`, `rangeBand`, `repeatLoop`, `causalLoop` (`sawtooth`, `pingPong`, `delayCounter`, `turbulence`), `logicGroup` (`AND`/`OR`/`XOR`), `boxFrame` (`rect`/`diamond`), reusable `functionCall` (bounded recursion depth `1..5`), and `slotPlaceholder`.
- **Straight-to-Studio + `? How It Works` Guide:** Opens immediately into a live editable artwork with a `?` guide covering JXL Art basics, studio features, shortcuts, offline PWA status, and full community credits.
- **Instant Preview & Authentic `.jxl` Bitstream:** Fast synchronous integer Modular preview while dragging or scrubbing paired seamlessly with a latest-wins debounced `libjxl` WASM worker for real byte size, compression ratio, and decoded PNG output. Each `.jxl` export binds strictly to the exact document snapshot that produced it.
- **Start New, Reset & Atomic Undo/Redo:** Choose starter templates (`Blank Canvas`, `Split Horizon`, `4-Quadrant Grid`, `Smooth Gradient`), revert undoably to the last loaded preset/starter/import with **Reset**, and scrub numbers or edit titles as single atomic undo steps (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`, `Cmd/Ctrl+Y`).
- **Bounded Randomizer:** One-click **Roll** button with adjustable randomness (`5%–100%` across *Subtle Nudge*, *Creative Remix*, and *Fresh Discovery*), Mulberry32 seeded PRNG, harmonious palettes, `AncestorBounds` safety, and **Lock Structure / Lock Colors / Lock Canvas & Codec** toggles.
- **Universal `.jxl` Import & Drag-and-Drop:** Click **Import** or drop any `.jxl`, `.tree`, `.txt`, or `.json` file anywhere on the window. Studio-exported `.jxl` files restore losslessly via the export registry (`jxla` JSON boxes, UTF-8 Studio JSON, and raw `jxl_from_tree` text are also supported). Any other binary `.jxl` image decodes via `libjxl` WASM and fits interactively into editable Visual Rules with live side-by-side preview, **Rule Detail (`16..240`)**, and fitting styles (*Clean Color Blocks*, *Smooth Gradient Ramps*, *Painterly + EPF*).
- **4-Tier Rabbit-Hole Gallery & 12 Motif Templates:** Jump from *First Steps* (palettes, golden ratios, tartan loops) into *Zero-Byte Feedback Loops* and *Codec Rule-Benders* (`RCT 0..41`, `DeltaPalette`, `Squeeze`, `Spline`, `Noise`, `NotLast` layers).
- **Direct Manipulation & Pixel Microscope:**
  - Hover or pin any rule to view its **Active Branch Pixel Mask** on the canvas.
  - Drag spatial handles (`x`/`y` thresholds, `rangeBand`, `boxFrame`) and **Vector `Spline`** Catmull-Rom control points directly on the artwork.
  - Click any pixel to inspect its causal neighbors (`W`, `N`, `NW`, `NE`), `WGH` error state, and exact active root-to-leaf rule path.
  - View **Proportional Rule Map** coverage bars and **Inline Histograms** to catch `0%` dead branches immediately.
- **Bi-Directional Code Mode:** Switch between **Visual Rules**, **Split**, and **Compiled JXL Code**, paste raw `jxl_from_tree` art, and click **Parse & Fold into Visual Rules**.
- **Rule Benders Inspector:** Configure all 34 verified `jxl_from_tree` directives — `Orientation 1..8`, `GroupShift`, `Bitdepth 1..32`, `Buffer Mode` (`auto | 16bit | 32bit`), `RCT 0..41`, `XYB` + `XYBFactors`, `CbYCr`, `DeltaPalette`, `Squeeze`, `PQ`/`HLG`, `P3`/`Rec2100`, `EPF 0..3`, `Gaborish`, 8-bin `Noise` curve, `Spline`, and `NotLast` + `BlendMode` extra layers.
- **Portable Sharing:** Copy `?studio=` links (preserving functions and higher-order rules) or `?zcode=` links compatible with `januschka.com/jxl-art/`.
- **Responsive Layout & Offline PWA:** Desktop **Canvas Focus** toggle, tablet slide-over settings drawer (`<= 1099px`), mobile bottom navigation bar (`< 768px`), non-blocking fonts, lazy-loaded modals, chunk-split bundles, and a generated service worker (`dist/sw.js`) that precaches the app shell and 2.27 MB `libjxl` WASM binary for offline use (including `?zcode=` and `?studio=` links).

## Architecture

- `src/engine/` — Pure TypeScript compiler, parser, exact-integer Modular evaluator, 34 directives & `RCT`/`DeltaPalette` math, 92 valid condition properties + 14 predictors, URL sharing, `.jxl` importer/adaptive tree fitter (`jxlImporter.ts`), bounded randomizer (`randomizer.ts`), and `libjxl` WASM worker client (independent render & decode queues).
- `src/presets/` — 16 gallery presets across 4 tiers (`gallery.ts`) and 12 one-click motif templates (`motifs.ts`).
- `src/components/` — Recursive rule workspace, function bar, proportional rule map, inline histograms, interactive canvas overlays, pixel trace microscope, bounded randomizer control, Rule Benders inspector, error boundary, and lazy-loaded gallery/share/import/guide modals.
- `src/styles/studio.css` — Dark creative-tool design system (`Space Grotesk`, `Inter`, `JetBrains Mono`).
- `public/` — Prebuilt Apache-2.0 `wasm/jxl.wasm`, PWA manifest, icons, `.nojekyll`, and `og-preview.png` social card.
- `.github/workflows/deploy.yml` — Automated test, subpath build, and GitHub Pages deployment workflow.

## Commands

```bash
npm install
npm run dev              # Start local Vite dev server
npm test                 # Run Vitest suite (auto-guards /usr/local/bin/jxl_from_tree + djxl in CI)
npm run build            # TypeScript check + production build (base: /)
npm run build:gh-pages   # Production build for GitHub Pages (base: /jpegxl-art/)
npm run preview          # Serve production dist/ locally
```

## Keyboard Shortcuts

- `Cmd/Ctrl + Z` — Undo
- `Cmd/Ctrl + Shift + Z` or `Cmd/Ctrl + Y` — Redo
- `?` — Open/close **How It Works & Credits** guide
- Scrub any numeric chip horizontally (`Shift` = 10× coarse, `Alt` = 0.1× fine, double-click to type)
- `Shift + Click` canvas when splines are active — Append a control point to the first spline

## Credits, Origins & Community

This studio stands on the shoulders of the JPEG XL community and visual-programming pioneers:

- **Original JXL Art Gallery:** <https://jpegxl.info/art/> — curated artworks & showcase featuring Jon Sneyers, Luca Versari (creator of `jxl_from_tree`), Surma, and JXL Art artists.
- **About JXL Art (Technical Model):** <https://jpegxl.info/art/#about-jxl-art>
- **JPEG XL Discord (`#jxl-art` channel):** <https://discord.gg/DqkQgDRTFu>
- **Helmut Januschka's JXL Art Playground:** <https://www.januschka.com/jxl-art/> — rules guide, interactive playground, and `?zcode=` link format.
- **`hjanuschka/jxl-art` (Apache-2.0):** <https://github.com/hjanuschka/jxl-art> — prebuilt `libjxl` WebAssembly wrapper.
- **JPEG XL Official Documentation:** <https://jpeg.org/jpegxl/documentation.html>
- **`libjxl` Reference Implementation (BSD-3-Clause):** <https://github.com/libjxl/libjxl>

### Rule-Visualization Inspirations

- `dtreeviz` (Terence Parr) — tree histograms and branch inspection
- Bret Victor (*Learnable Programming*) — bi-directional live inspection and direct scrubbing
- *Cellpond* & *Sandspiel Studio* (Lu Wilson & Max Bittker) — visual spatial rule authoring
- *tixy.land* (Martin Kleppe) — immediate coordinate-driven pattern exploration
- *The Book of Shaders* (Patricio Gonzalez Vivo) — approachable mathematical visuals
- *Cuttle* & *Desmos* — parametric composition and interactive region splitting

See [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md) for third-party license notices.
