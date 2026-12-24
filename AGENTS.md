# AGENTS.md — Notaro

## Project Overview

**Notaro** is a standalone Windows 10/11 desktop note-taking application built for stylus and graphics tablet input with an infinite vector canvas (inspired by Samsung Notes). All data is 100% local to the user's machine — no cloud services, no user accounts, and no telemetry.

## Tech Stack

- **Desktop Shell:** Tauri 2 (Rust backend, WebView2 runtime on Windows)
- **Frontend:** React 18+, TypeScript (`strict: true`), Vite
- **Inking Engine:** Pointer Events (`pointerrawupdate` / `getCoalescedEvents()` with `pointermove` fallback) + `perfect-freehand`
- **Rendering:** Dual-layer DPR-scaled HTML5 Canvas 2D (base layer for dot grid + committed vector `Path2D` strokes; active overlay for the in-progress stroke)
- **Testing:** Vitest

## Architecture Invariants

1. **World vs. Screen Coordinates:** All stroke points and bounding boxes are stored strictly in world coordinates (`{ x, y, pressure }`). Screen-to-world and world-to-screen conversions live in `src/canvas/camera.ts` and are driven exclusively by `Camera { x, y, zoom }`.
2. **Vector Sharpness at Any Zoom:** Never rasterize strokes into fixed-resolution bitmaps as the source of truth. Committed strokes keep their raw points and a `Path2D` built in world space, rendered through the camera transform scaled by `window.devicePixelRatio`.
3. **Zero React Re-renders in the Hot Drawing Loop:** Pointer input sampling, active stroke buffering, and active-layer rendering must run imperatively via refs and `requestAnimationFrame`. Only throttled HUD telemetry and committed state changes cross into React state.
4. **Hardware Pen Pressure:** When `pointerType === "pen"`, always pass `simulatePressure: false` to `perfect-freehand` so physical tablet pressure controls stroke width. For non-pen pointers (`mouse`, `touch`), `simulatePressure: true` may be used.
5. **No `desynchronized: true` on Transparent Overlays:** Avoid `desynchronized: true` on alpha-enabled canvases layered with DOM HUD elements on Windows/WebView2 to prevent DWM flickering and artifacts.
6. **Minimal Tauri Capabilities:** Keep `src-tauri/capabilities/default.json` locked down to only the permissions required by the current phase.

## Language & Code Conventions

- All source code, file names, comments, UI labels, and Git commit messages must be written in **English**.
- TypeScript strict mode is mandatory (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`, `noFallthroughCasesInSwitch`). Do not use `any`.
- Keep pure math/geometry helpers in `src/canvas/` decoupled from React so they can be unit tested directly.
- Phase 1 scope excludes disk persistence (`Documents\Notaro`), folders, eraser, selection, and PDF support.

## Commands

- `npm run dev` — Start the Vite dev server on `http://localhost:1420`.
- `npm run typecheck` — Run strict TypeScript type checking (`tsc --noEmit`).
- `npm test` — Run unit tests with Vitest (`vitest run`).
- `npm run build` — Typecheck and build the production frontend bundle into `dist/`.
- `npm run tauri dev` — Launch the native Tauri 2 desktop window (requires Rust MSVC toolchain & VS C++ Build Tools).
- `npm run tauri build` — Build the native Windows installer (requires Rust MSVC toolchain & VS C++ Build Tools).
