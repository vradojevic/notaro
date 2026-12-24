# AGENTS.md — Notaro

## Project Overview

**Notaro** is a standalone Windows 10/11 desktop note-taking application built for stylus and graphics tablet input with an infinite vector canvas (inspired by Samsung Notes). All data is 100% local to the user's machine — no cloud services, no user accounts, and no telemetry.

## Tech Stack

- **Desktop Shell:** Tauri 2 (Rust backend, WebView2 runtime on Windows, `@tauri-apps/plugin-fs` for local JSON note storage in `Documents/Notaro/`)
- **Frontend:** React 18+, TypeScript (`strict: true`), Vite
- **Inking Engine:** Pointer Events (`pointerrawupdate` / `getCoalescedEvents()` with `pointermove` fallback) + `perfect-freehand`
- **Rendering:** Dual-layer DPR-scaled HTML5 Canvas 2D (base layer for adaptive paper patterns + two-pass committed vector `Path2D` strokes with highlighters under pen ink; active overlay for the in-progress stroke)
- **Storage:** Decoupled `src/storage/` module (`NoteStorage` interface with `TauriFsNoteStorage` for `Documents/Notaro/*.json` and `BrowserLocalNoteStorage` fallback for browser dev)
- **Testing:** Vitest

## Architecture Invariants

1. **World vs. Screen Coordinates:** All stroke points and bounding boxes are stored strictly in world coordinates (`{ x, y, pressure }`). Screen-to-world and world-to-screen conversions live in `src/canvas/camera.ts` and are driven exclusively by `Camera { x, y, zoom }`.
2. **Vector Sharpness at Any Zoom:** Never rasterize strokes into fixed-resolution bitmaps as the source of truth. Committed strokes keep their raw points and a cached world-space `Path2D`, rendered through the camera transform scaled by `window.devicePixelRatio`. Zooming and panning must never re-run `perfect-freehand` for committed strokes.
3. **Highlighter Layering:** Committed strokes render in two passes — highlighters first (semi-transparent) and pen ink second (opaque) — so highlighters never obscure or wash out handwritten text.
4. **Zero React Re-renders in the Hot Drawing Loop:** Pointer input sampling, active stroke buffering, hit-testing, and canvas rendering must run imperatively via refs and `requestAnimationFrame`. Only throttled HUD telemetry and committed state changes cross into React state.
5. **Hardware Pen Pressure:** When `pointerType === "pen"`, always pass `simulatePressure: false` to `perfect-freehand` so physical tablet pressure controls stroke width. For non-pen pointers (`mouse`, `touch`), `simulatePressure: true` may be used.
6. **No `desynchronized: true` on Transparent Overlays:** Avoid `desynchronized: true` on alpha-enabled canvases layered with DOM HUD elements on Windows/WebView2 to prevent DWM flickering and artifacts.
7. **Minimal Scoped Tauri Capabilities:** Keep `src-tauri/capabilities/default.json` locked down strictly to `$DOCUMENT/Notaro` and `$DOCUMENT/Notaro/**` and only the permissions required by the current phase.

## Language & Code Conventions

- All source code, file names, comments, UI labels, and Git commit messages must be written in **English**.
- TypeScript strict mode is mandatory (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`, `noFallthroughCasesInSwitch`). Do not use `any`.
- Keep pure math/geometry/history/storage helpers decoupled from React so they can be unit tested directly.
- Phase 2 scope excludes lasso selection, image insertion, and PDF import (planned for Phase 3).

## Commands

- `npm run dev` — Start the Vite dev server on `http://localhost:1420`.
- `npm run typecheck` — Run strict TypeScript type checking (`tsc --noEmit`).
- `npm test` — Run unit tests with Vitest (`vitest run`).
- `npm run build` — Typecheck and build the production frontend bundle into `dist/`.
- `npm run tauri dev` — Launch the native Tauri 2 desktop window (requires Rust MSVC toolchain & VS C++ Build Tools).
- `npm run tauri build` — Build the native Windows installer (requires Rust MSVC toolchain & VS C++ Build Tools).
