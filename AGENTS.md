# AGENTS.md — Notaro

## Project Overview

**Notaro** is a standalone Windows 10/11 desktop note-taking application built for stylus and graphics tablet input with an infinite vector canvas (inspired by Samsung Notes & Inkodo). All data is 100% local to the user's machine — no cloud services, no user accounts, and no telemetry.

## Tech Stack

- **Desktop Shell:** Tauri 2 (Rust backend, WebView2 runtime on Windows, `@tauri-apps/plugin-fs` for local JSON notes and binary image assets in `Documents/Notaro/`)
- **Frontend:** React 18+, TypeScript (`strict: true`), Vite
- **Inking Engine:** Pointer Events (`pointerrawupdate` / `getCoalescedEvents()` with `pointermove` fallback) + `StrokeInputFilter` (zoom-aware min-distance & EMA smoothing) + `perfect-freehand` + imperative C1 quadratic Bézier `Path2D`
- **Rendering:** Dual-layer HiDPI HTML5 Canvas 2D (`devicePixelContentBoxSize` exact backing store; base layer renders paper pattern -> images -> semi-transparent highlighters -> opaque pen ink; active overlay renders active stroke, lasso loop, live selection transform preview, and crisp selection handles)
- **Cursor:** Crisp vector HTML/SVG overlay (`CanvasCursorOverlay`) positioned imperatively via `translate3d` (`cursor: none` over canvas) so it remains sharp at any DPI and stays visible while pressing the stylus on graphics tablets
- **Storage:** Decoupled `src/storage/` module (`NoteStorage` interface with `TauriFsNoteStorage` for `Documents/Notaro/*.json` + `Documents/Notaro/assets/*` and `BrowserLocalNoteStorage` using `localStorage` + `IndexedDB` fallback for browser dev)
- **Testing:** Vitest

## Architecture Invariants

1. **World vs. Screen Coordinates:** All stroke points, image rectangles, and bounding boxes are stored strictly in world coordinates (`{ x, y, pressure }` / `{ x, y, width, height }`). Screen-to-world and world-to-screen conversions live in `src/canvas/camera.ts` and are driven exclusively by `Camera { x, y, zoom }`.
2. **Vector Sharpness at Any Zoom:** Never rasterize strokes into fixed-resolution bitmaps as the source of truth. Committed strokes keep their raw points and a cached world-space `Path2D` constructed from C1 quadratic Bézier curves (`quadraticCurveTo`), rendered through exact HiDPI physical pixel transforms. Zooming and panning must never re-run `perfect-freehand` for committed strokes.
3. **Layer Ordering:** Committed base layer always renders in strict bottom-to-top order: (1) paper + adaptive pattern, (2) canvas images, (3) highlighters (semi-transparent), (4) pen ink (opaque) — so users can write and highlight cleanly over images without washing out text.
4. **Zero React Re-renders in the Hot Drawing Loop:** Pointer input sampling, input filtering, cursor overlay positioning, active stroke buffering, hit-testing, and canvas rendering must run imperatively via refs and `requestAnimationFrame`. Only throttled HUD telemetry and committed state changes cross into React state.
5. **Hardware Pen Pressure:** When `pointerType === "pen"`, always pass `simulatePressure: false` to `perfect-freehand` so physical tablet pressure controls stroke width. For non-pen pointers (`mouse`, `touch`), `simulatePressure: true` may be used.
6. **No `desynchronized: true` on Transparent Overlays:** Avoid `desynchronized: true` on alpha-enabled canvases layered with DOM HUD elements on Windows/WebView2 to prevent DWM flickering and artifacts.
7. **Minimal Scoped Tauri Capabilities:** Keep `src-tauri/capabilities/default.json` locked down strictly to `$DOCUMENT/Notaro` and `$DOCUMENT/Notaro/**` and only the permissions required by the current phase.

## Language & Code Conventions

- All source code, file names, comments, UI labels, and Git commit messages must be written in **English**.
- TypeScript strict mode is mandatory (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`, `noFallthroughCasesInSwitch`). Do not use `any`.
- Keep pure math/geometry/filter/lasso/history/storage helpers decoupled from React so they can be unit tested directly.
- Phase 3 scope excludes PDF import and export (planned for Phase 4).

## Commands

- `npm run dev` — Start the Vite dev server on `http://localhost:1420`.
- `npm run typecheck` — Run strict TypeScript type checking (`tsc --noEmit`).
- `npm test` — Run unit tests with Vitest (`vitest run`).
- `npm run build` — Typecheck and build the production frontend bundle into `dist/`.
- `npm run tauri dev` — Launch the native Tauri 2 desktop window (requires Rust MSVC toolchain & VS C++ Build Tools).
- `npm run tauri build` — Build the native Windows installer (requires Rust MSVC toolchain & VS C++ Build Tools).
