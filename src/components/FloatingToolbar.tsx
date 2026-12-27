import {
  memo,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import {
  ERASER_SIZE_PRESETS,
  ERASER_SIZE_RANGE,
  FOUNTAIN_SIZE_PRESETS,
  FOUNTAIN_SIZE_RANGE,
  HIGHLIGHTER_SIZE_PRESETS,
  HIGHLIGHTER_SIZE_RANGE,
  PEN_SIZE_PRESETS,
  PEN_SIZE_RANGE,
  buildStrokeSvgPath,
  createStrokeStyle,
  resolveInkDisplayColor,
} from '../canvas/stroke.ts';
import type {
  CanvasBackground,
  EraserMode,
  InkTool,
  NoteBackground,
  PaperTheme,
  ToolMode,
} from '../canvas/types.ts';
import {
  NOTE_COLOR_PALETTE,
  QUICK_TOOLBAR_COLORS,
  normalizeHexColor,
} from '../settings/colors.ts';
import type { ShortcutMap } from '../settings/shortcuts.ts';

interface FloatingToolbarProps {
  tool: ToolMode;
  activeInkTool: InkTool;
  inkColor: string;
  inkSize: number;
  penColor: string;
  fountainColor: string;
  highlighterColor: string;
  penPressureEnabled: boolean;
  eraserSize: number;
  eraserMode: EraserMode;
  eraserMatchCursor: boolean;
  recentColors: readonly string[];
  background: NoteBackground;
  shortcuts: ShortcutMap;
  isSpacePanning: boolean;
  hasContent: boolean;
  onSelectTool: (tool: ToolMode) => void;
  onSelectColor: (color: string) => void;
  onSelectSize: (size: number) => void;
  onTogglePenPressure: (enabled: boolean) => void;
  onChangeEraserSize: (size: number) => void;
  onChangeEraserMode: (mode: EraserMode) => void;
  onToggleEraserMatchCursor: () => void;
  onChangeBackground: (pattern: CanvasBackground) => void;
  onChangeTheme: (theme: PaperTheme) => void;
  onInsertImageFile: (file: File) => void;
  onClear: () => void;
}

type OpenPopover = 'color' | 'size' | 'paper' | null;

const BACKGROUND_OPTIONS: readonly {
  readonly value: CanvasBackground;
  readonly label: string;
}[] = [
  { value: 'square-grid', label: 'Grid' },
  { value: 'dot-grid', label: 'Dot' },
  { value: 'ruled-lines', label: 'Ruled' },
  { value: 'blank', label: 'Blank' },
];

const FOUNTAIN_PREVIEW_POINTS = [
  { x: 18, y: 31, pressure: 0.45 },
  { x: 46, y: 15, pressure: 0.55 },
  { x: 78, y: 17, pressure: 0.6 },
  { x: 108, y: 31, pressure: 0.55 },
  { x: 142, y: 27, pressure: 0.5 },
  { x: 178, y: 14, pressure: 0.45 },
] as const;

function blurAfterClick(event: MouseEvent<HTMLButtonElement>): void {
  event.currentTarget.blur();
}

export const FloatingToolbar = memo(function FloatingToolbar({
  tool,
  activeInkTool,
  inkColor,
  inkSize,
  penColor,
  fountainColor,
  highlighterColor,
  penPressureEnabled,
  eraserSize,
  eraserMode,
  eraserMatchCursor,
  recentColors,
  background,
  shortcuts,
  isSpacePanning,
  hasContent,
  onSelectTool,
  onSelectColor,
  onSelectSize,
  onTogglePenPressure,
  onChangeEraserSize,
  onChangeEraserMode,
  onToggleEraserMatchCursor,
  onChangeBackground,
  onChangeTheme,
  onInsertImageFile,
  onClear,
}: FloatingToolbarProps) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [hexDraft, setHexDraft] = useState<string>(inkColor);
  const dockRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setHexDraft(inkColor);
  }, [inkColor]);

  useEffect(() => {
    if (openPopover === null) {
      return;
    }

    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (
        dockRef.current &&
        event.target instanceof Node &&
        !dockRef.current.contains(event.target)
      ) {
        setOpenPopover(null);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenPopover(null);
      }
    };

    window.addEventListener('pointerdown', handleOutsidePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('pointerdown', handleOutsidePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [openPopover]);

  const penActive = tool === 'pen' && !isSpacePanning;
  const fountainActive = tool === 'fountain' && !isSpacePanning;
  const highlighterActive = tool === 'highlighter' && !isSpacePanning;
  const eraserActive = tool === 'eraser' && !isSpacePanning;
  const lassoActive = tool === 'lasso' && !isSpacePanning;
  const panActive = tool === 'pan' || isSpacePanning;

  const penTipColor = resolveInkDisplayColor(penColor, background.theme);
  const fountainTipColor = resolveInkDisplayColor(
    fountainColor,
    background.theme,
  );
  const highlighterTipColor = resolveInkDisplayColor(
    highlighterColor,
    background.theme,
  );
  const activeDisplayColor = resolveInkDisplayColor(inkColor, background.theme);

  const sizePresets: readonly number[] = eraserActive
    ? ERASER_SIZE_PRESETS
    : activeInkTool === 'highlighter'
      ? HIGHLIGHTER_SIZE_PRESETS
      : activeInkTool === 'fountain'
        ? FOUNTAIN_SIZE_PRESETS
        : PEN_SIZE_PRESETS;
  const sizeRange = eraserActive
    ? ERASER_SIZE_RANGE
    : activeInkTool === 'highlighter'
      ? HIGHLIGHTER_SIZE_RANGE
      : activeInkTool === 'fountain'
        ? FOUNTAIN_SIZE_RANGE
        : PEN_SIZE_RANGE;
  const activeWeightValue = eraserActive ? eraserSize : inkSize;
  const handleSelectWeightValue = eraserActive
    ? onChangeEraserSize
    : onSelectSize;
  const sizeTitle = eraserActive
    ? 'Eraser Settings'
    : activeInkTool === 'highlighter'
      ? 'Highlighter Weight'
      : activeInkTool === 'fountain'
        ? 'Fountain Nib Weight'
        : 'Pen Weight';

  const isCustomColorActive = !QUICK_TOOLBAR_COLORS.some(
    (p) => p.value.toLowerCase() === inkColor.toLowerCase(),
  );

  const togglePopover = (target: Exclude<OpenPopover, null>) => {
    setOpenPopover((prev) => (prev === target ? null : target));
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onInsertImageFile(file);
    }
    event.target.value = '';
  };

  return (
    <nav
      ref={dockRef}
      className="studio-dock"
      aria-label="Studio ink tray"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only-file-input"
        aria-label="Insert image file"
        onChange={handleFileChange}
      />

      {/* Left Cluster: Sculpted Writing Instruments + Canvas Tools */}
      <div className="dock-cluster">
        {/* Pen — dynamic vector nib silhouette */}
        <button
          type="button"
          className={`dock-tool-btn${penActive ? ' is-active' : ''}`}
          data-tooltip={
            shortcuts['tool.pen'] ? `Pen  ${shortcuts['tool.pen']}` : 'Pen'
          }
          aria-label="Pen"
          aria-pressed={penActive}
          onClick={(e) => {
            onSelectTool('pen');
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-nib-svg"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            {/* Pen barrel */}
            <path
              d="M8.5 21V11.2L12 4.2l3.5 7V21"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            <path
              d="M8.5 13.5h7"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            {/* Dynamic ink-tinted tip */}
            <path
              d="M10.1 8.4 12 4.4l1.9 4H10.1Z"
              fill={penTipColor}
            />
          </svg>
          <span className="dock-active-pip" aria-hidden="true" />
        </button>

        {/* Fountain Pen — dynamic calligraphy nib silhouette */}
        <button
          type="button"
          className={`dock-tool-btn${fountainActive ? ' is-active' : ''}`}
          data-tooltip={
            shortcuts['tool.fountain']
              ? `Fountain Pen  ${shortcuts['tool.fountain']}`
              : 'Fountain Pen'
          }
          aria-label="Fountain Pen"
          aria-pressed={fountainActive}
          onClick={(e) => {
            onSelectTool('fountain');
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-nib-svg"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            {/* Dynamic ink-tinted nib head */}
            <path
              d="M12 3.4 7.8 11.4l2 4.6h4.4l2-4.6L12 3.4Z"
              fill={fountainTipColor}
              fillOpacity="0.22"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            {/* Ink tip + breather hole */}
            <path
              d="M12 3.4 9.7 8.4h4.6L12 3.4Z"
              fill={fountainTipColor}
            />
            <path
              d="M12 3.6v6.2"
              stroke="currentColor"
              strokeWidth="1.3"
            />
            <circle cx="12" cy="11.2" r="1.35" fill={fountainTipColor} />
            {/* Collar */}
            <path
              d="M9 16h6v4.5H9V16Z"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
          <span className="dock-active-pip" aria-hidden="true" />
        </button>

        {/* Highlighter — dynamic bevelled chisel marker */}
        <button
          type="button"
          className={`dock-tool-btn${highlighterActive ? ' is-active' : ''}`}
          data-tooltip={
            shortcuts['tool.highlighter']
              ? `Highlighter  ${shortcuts['tool.highlighter']}`
              : 'Highlighter'
          }
          aria-label="Highlighter"
          aria-pressed={highlighterActive}
          onClick={(e) => {
            onSelectTool('highlighter');
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-nib-svg"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            {/* Chisel tip tinted with highlighter ink */}
            <path
              d="M9.5 8.5 14.5 5.2v5.3h-5v-2Z"
              fill={highlighterTipColor}
              stroke="currentColor"
              strokeWidth="1.45"
              strokeLinejoin="round"
            />
            {/* Marker body */}
            <path
              d="M7.5 21v-8.8l1.6-1.7h5.8l1.6 1.7V21"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            <path
              d="M8.5 15.2h7"
              stroke={highlighterTipColor}
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeOpacity="0.8"
            />
          </svg>
          <span className="dock-active-pip" aria-hidden="true" />
        </button>

        {/* Eraser */}
        <button
          type="button"
          className={`dock-tool-btn${eraserActive ? ' is-active' : ''}`}
          data-tooltip={
            shortcuts['tool.eraser']
              ? `Eraser  ${shortcuts['tool.eraser']}`
              : 'Eraser'
          }
          aria-label="Eraser"
          aria-pressed={eraserActive}
          onClick={(e) => {
            onSelectTool('eraser');
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
            <path d="M22 21H7" />
            <path d="m5 11 9 9" />
          </svg>
          <span className="dock-active-pip" aria-hidden="true" />
        </button>

        {/* Lasso */}
        <button
          type="button"
          className={`dock-tool-btn${lassoActive ? ' is-active' : ''}`}
          data-tooltip={
            shortcuts['tool.lasso']
              ? `Lasso  ${shortcuts['tool.lasso']}`
              : 'Lasso'
          }
          aria-label="Lasso"
          aria-pressed={lassoActive}
          onClick={(e) => {
            onSelectTool('lasso');
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M7 22a5 5 0 0 1-2-4" />
            <path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1" />
            <path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
          </svg>
          <span className="dock-active-pip" aria-hidden="true" />
        </button>

        {/* Pan */}
        <button
          type="button"
          className={`dock-tool-btn${panActive ? ' is-active' : ''}`}
          data-tooltip={
            shortcuts['tool.pan']
              ? `Pan  ${shortcuts['tool.pan']} / Space`
              : 'Pan  Space'
          }
          aria-label="Pan"
          aria-pressed={panActive}
          onClick={(e) => {
            onSelectTool('pan');
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M18 11V6a2 2 0 0 0-4 0v4" />
            <path d="M14 10V4a2 2 0 0 0-4 0v6" />
            <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
            <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.4L3.3 16a2 2 0 0 1 2.9-2.7L6 13" />
          </svg>
          <span className="dock-active-pip" aria-hidden="true" />
        </button>
      </div>

      <span className="dock-divider" aria-hidden="true" />

      {/* Center Cluster: Architectural Ink Wells + Instant Stroke Weight Pill */}
      <div className="dock-cluster">
        <div className="ink-wells" role="group" aria-label="Ink wells">
          {QUICK_TOOLBAR_COLORS.map((preset) => {
            const isSelected =
              inkColor.toLowerCase() === preset.value.toLowerCase();
            return (
              <button
                key={preset.value}
                type="button"
                className={`ink-well-btn ink-well-quick${isSelected ? ' is-selected' : ''}`}
                data-tooltip={preset.name}
                aria-label={preset.name}
                aria-pressed={isSelected}
                onClick={(e) => {
                  onSelectColor(preset.value);
                  blurAfterClick(e);
                }}
              >
                <span
                  className="ink-well-dot"
                  style={{
                    backgroundColor: resolveInkDisplayColor(
                      preset.value,
                      background.theme,
                    ),
                  }}
                />
              </button>
            );
          })}

          {/* Custom Color Wheel & Upward Color Palette Popover */}
          <div className="dock-popover-anchor">
            <button
              type="button"
              className={`ink-well-btn ink-well-wheel${openPopover === 'color' ? ' is-open' : ''}${isCustomColorActive ? ' is-selected' : ''}`}
              data-tooltip="More Colors"
              aria-label="Open color palette"
              aria-expanded={openPopover === 'color'}
              style={
                {
                  '--active-ink': activeDisplayColor,
                } as CSSProperties
              }
              onClick={(e) => {
                togglePopover('color');
                blurAfterClick(e);
              }}
            >
              <span
                className="ink-well-dot is-wheel"
                style={
                  isCustomColorActive
                    ? { background: activeDisplayColor }
                    : undefined
                }
              />
            </button>

            {openPopover === 'color' && (
              <div
                className="dock-popover dock-popover-colors"
                role="dialog"
                aria-label="Color palette"
              >
                {NOTE_COLOR_PALETTE.map((group) => (
                  <div key={group.label} className="palette-group">
                    <div className="popover-section-title">{group.label}</div>
                    <div className="palette-grid">
                      {group.colors.map((swatch) => {
                        const isSelected =
                          inkColor.toLowerCase() === swatch.value.toLowerCase();
                        return (
                          <button
                            key={swatch.value}
                            type="button"
                            className={`palette-cell${isSelected ? ' is-selected' : ''}`}
                            title={swatch.name}
                            aria-label={swatch.name}
                            aria-pressed={isSelected}
                            onClick={(e) => {
                              onSelectColor(swatch.value);
                              blurAfterClick(e);
                            }}
                          >
                            <span
                              className="palette-cell-dot"
                              style={{
                                backgroundColor: resolveInkDisplayColor(
                                  swatch.value,
                                  background.theme,
                                ),
                              }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

                <div className="palette-divider" />

                <div className="palette-custom-row">
                  <label
                    className="palette-picker-label"
                    title="Pick custom color"
                  >
                    <input
                      type="color"
                      className="palette-native-picker"
                      value={normalizeHexColor(inkColor) ?? '#1c1917'}
                      aria-label="Custom color picker"
                      onChange={(e) => onSelectColor(e.target.value)}
                    />
                    <span
                      className="palette-picker-preview"
                      style={{ backgroundColor: activeDisplayColor }}
                    />
                  </label>

                  <input
                    type="text"
                    className="palette-hex-input"
                    value={hexDraft}
                    maxLength={7}
                    spellCheck={false}
                    aria-label="Custom HEX color"
                    placeholder="#1c1917"
                    onChange={(e) => {
                      const val = e.target.value;
                      setHexDraft(val);
                      const normalized = normalizeHexColor(val);
                      if (normalized) {
                        onSelectColor(normalized);
                      }
                    }}
                    onBlur={() => {
                      const normalized = normalizeHexColor(hexDraft);
                      if (normalized) {
                        onSelectColor(normalized);
                        setHexDraft(normalized);
                      } else {
                        setHexDraft(inkColor);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const normalized = normalizeHexColor(hexDraft);
                        if (normalized) {
                          onSelectColor(normalized);
                          setHexDraft(normalized);
                        }
                        e.currentTarget.blur();
                      }
                    }}
                  />
                </div>

                {recentColors.length > 0 && (
                  <div className="palette-group">
                    <div className="popover-section-title">Recent Colors</div>
                    <div className="palette-grid">
                      {recentColors.map((recentHex) => {
                        const isSelected =
                          inkColor.toLowerCase() === recentHex.toLowerCase();
                        return (
                          <button
                            key={recentHex}
                            type="button"
                            className={`palette-cell${isSelected ? ' is-selected' : ''}`}
                            title={recentHex}
                            aria-label={`Recent color ${recentHex}`}
                            aria-pressed={isSelected}
                            onClick={(e) => {
                              onSelectColor(recentHex);
                              blurAfterClick(e);
                            }}
                          >
                            <span
                              className="palette-cell-dot"
                              style={{
                                backgroundColor: resolveInkDisplayColor(
                                  recentHex,
                                  background.theme,
                                ),
                              }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Instant 3 Weight Dots + Clickable Mono Precision Popover Trigger */}
        <div className="dock-popover-anchor">
          <div
            className="weight-pill"
            role="group"
            aria-label={eraserActive ? 'Eraser size' : 'Stroke weight'}
          >
            {eraserActive && (
              <>
                <button
                  type="button"
                  className={`weight-cursor-btn${eraserMatchCursor ? ' is-active' : ''}`}
                  title={
                    eraserMatchCursor
                      ? `Cursor size active (click to restore ${eraserSize}px ring)`
                      : 'Match cursor dot size (no ring)'
                  }
                  aria-label="Match cursor dot size"
                  aria-pressed={eraserMatchCursor}
                  onClick={(e) => {
                    onToggleEraserMatchCursor();
                    blurAfterClick(e);
                  }}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 14 14"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle
                      cx="7"
                      cy="7"
                      r="2.6"
                      fill="currentColor"
                    />
                  </svg>
                </button>
                <span className="weight-pill-sep" aria-hidden="true" />
              </>
            )}

            {sizePresets.map((presetSize, idx) => {
              const isSelected =
                (!eraserActive || !eraserMatchCursor) &&
                Math.abs(activeWeightValue - presetSize) < 0.01;
              const visualDotDiameter = [5, 8, 12][idx] ?? 8;
              return (
                <button
                  key={presetSize}
                  type="button"
                  className={`weight-dot-btn${isSelected ? ' is-active' : ''}`}
                  title={`${presetSize}px`}
                  aria-label={`${eraserActive ? 'Eraser' : 'Stroke'} size ${presetSize}px`}
                  aria-pressed={isSelected}
                  onClick={(e) => {
                    handleSelectWeightValue(presetSize);
                    blurAfterClick(e);
                  }}
                >
                  <span
                    className="weight-dot-circle"
                    style={{
                      width: `${visualDotDiameter}px`,
                      height: `${visualDotDiameter}px`,
                    }}
                  />
                </button>
              );
            })}

            <button
              type="button"
              className={`weight-readout-btn${openPopover === 'size' ? ' is-open' : ''}`}
              title={
                eraserActive
                  ? 'Eraser size and mode'
                  : 'Precision stroke weight'
              }
              aria-expanded={openPopover === 'size'}
              onClick={(e) => {
                togglePopover('size');
                blurAfterClick(e);
              }}
            >
              {eraserActive && eraserMatchCursor
                ? 'Dot'
                : `${activeWeightValue}px`}
            </button>
          </div>

          {openPopover === 'size' && (
            <div
              className="dock-popover dock-popover-size"
              role="dialog"
              aria-label={sizeTitle}
            >
              <div className="popover-section-title">{sizeTitle}</div>

              {eraserActive ? (
                <>
                  {/* Live 1:1 visual eraser preview (dot only when Cursor Size is active) */}
                  <div className="stroke-live-preview" aria-hidden="true">
                    <svg viewBox="0 0 200 72" width="100%" height="56">
                      {!eraserMatchCursor && (
                        <>
                          <circle
                            cx="100"
                            cy="36"
                            r={Math.min(32, Math.max(4, eraserSize * 0.5))}
                            fill="rgba(200, 85, 46, 0.08)"
                            stroke="rgba(255, 255, 255, 0.85)"
                            strokeWidth="2.4"
                          />
                          <circle
                            cx="100"
                            cy="36"
                            r={Math.min(32, Math.max(4, eraserSize * 0.5))}
                            fill="none"
                            stroke="var(--text-primary)"
                            strokeWidth="1.2"
                          />
                        </>
                      )}
                      <circle
                        cx="100"
                        cy="36"
                        r="2.8"
                        fill="#111827"
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    </svg>
                  </div>

                  <div className="popover-toggle-row">
                    <span className="size-slider-label">Cursor Size (Dot)</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={eraserMatchCursor}
                      className={`toggle-switch${eraserMatchCursor ? ' is-on' : ''}`}
                      onClick={(e) => {
                        onToggleEraserMatchCursor();
                        blurAfterClick(e);
                      }}
                    >
                      <span className="toggle-switch-thumb" />
                    </button>
                  </div>

                  <label
                    className={`size-slider-row${eraserMatchCursor ? ' is-muted' : ''}`}
                  >
                    <span className="size-slider-label">Size</span>
                    <input
                      type="range"
                      min={sizeRange.min}
                      max={sizeRange.max}
                      step={sizeRange.step}
                      value={eraserSize}
                      onChange={(e) =>
                        onChangeEraserSize(Number(e.target.value))
                      }
                    />
                    <span className="size-slider-value">{eraserSize}px</span>
                  </label>

                  <div className="eraser-mode-section">
                    <div className="popover-section-title">Eraser Mode</div>
                    <div
                      className="paper-theme-row"
                      role="group"
                      aria-label="Eraser mode"
                    >
                      <button
                        type="button"
                        className={`popover-chip${eraserMode === 'stroke' ? ' is-active' : ''}`}
                        title="Erases entire stroke on touch"
                        aria-pressed={eraserMode === 'stroke'}
                        onClick={(e) => {
                          onChangeEraserMode('stroke');
                          blurAfterClick(e);
                        }}
                      >
                        Stroke
                      </button>
                      <button
                        type="button"
                        className={`popover-chip${eraserMode === 'area' ? ' is-active' : ''}`}
                        title="Erases only the path covered by the cursor circle"
                        aria-pressed={eraserMode === 'area'}
                        onClick={(e) => {
                          onChangeEraserMode('area');
                          blurAfterClick(e);
                        }}
                      >
                        Area
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Live stroke preview (true oblique calligraphy nib for Fountain Pen) */}
                  <div className="stroke-live-preview" aria-hidden="true">
                    <svg viewBox="0 0 200 44" width="100%" height="44">
                      {activeInkTool === 'fountain' ? (
                        <path
                          d={buildStrokeSvgPath(
                            FOUNTAIN_PREVIEW_POINTS,
                            'pen',
                            createStrokeStyle(
                              'fountain',
                              activeDisplayColor,
                              Math.min(18, Math.max(2, inkSize)),
                              false,
                            ),
                            true,
                            false,
                            'fountain',
                          )}
                          fill={activeDisplayColor}
                        />
                      ) : (
                        <path
                          d="M 16 28 C 58 8, 102 38, 142 18 C 160 10, 174 16, 184 22"
                          fill="none"
                          stroke={activeDisplayColor}
                          strokeWidth={Math.min(26, Math.max(1.5, inkSize))}
                          strokeLinecap="round"
                          strokeOpacity={
                            activeInkTool === 'highlighter' ? 0.36 : 1
                          }
                        />
                      )}
                    </svg>
                  </div>

                  <label className="size-slider-row">
                    <span className="size-slider-label">Width</span>
                    <input
                      type="range"
                      min={sizeRange.min}
                      max={sizeRange.max}
                      step={sizeRange.step}
                      value={inkSize}
                      onChange={(e) => onSelectSize(Number(e.target.value))}
                    />
                    <span className="size-slider-value">{inkSize}px</span>
                  </label>

                  {activeInkTool !== 'highlighter' && (
                    <div className="popover-toggle-row">
                      <span className="size-slider-label">Pen Pressure</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={penPressureEnabled}
                        className={`toggle-switch${penPressureEnabled ? ' is-on' : ''}`}
                        onClick={(e) => {
                          onTogglePenPressure(!penPressureEnabled);
                          blurAfterClick(e);
                        }}
                      >
                        <span className="toggle-switch-thumb" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <span className="dock-divider" aria-hidden="true" />

      {/* Right Cluster: Insert Image, Paper Style, Clear Canvas */}
      <div className="dock-cluster">
        <button
          type="button"
          className="dock-util-btn"
          data-tooltip="Insert Image  Ctrl+V"
          aria-label="Insert Image"
          onClick={(e) => {
            setOpenPopover(null);
            fileInputRef.current?.click();
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="18" height="18" rx="2.5" />
            <circle cx="9" cy="9" r="2" />
            <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
          </svg>
        </button>

        {/* Paper Style Popover (right-aligned so it never overflows right viewport edge) */}
        <div className="dock-popover-anchor">
          <button
            type="button"
            className={`dock-util-btn${openPopover === 'paper' ? ' is-open' : ''}`}
            data-tooltip="Paper Style"
            aria-label="Paper Style"
            aria-expanded={openPopover === 'paper'}
            onClick={(e) => {
              togglePopover('paper');
              blurAfterClick(e);
            }}
          >
            <svg
              className="dock-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2.5" />
              <path d="M3 9h18" />
              <path d="M3 15h18" />
              <path d="M9 3v18" />
              <path d="M15 3v18" />
            </svg>
          </button>

          {openPopover === 'paper' && (
            <div
              className="dock-popover dock-popover-paper is-align-right"
              role="dialog"
              aria-label="Paper Style"
            >
              <div className="popover-section-title">Paper Pattern</div>
              <div className="paper-visual-grid">
                {BACKGROUND_OPTIONS.map((option) => {
                  const isActive = background.pattern === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={`paper-tile-btn${isActive ? ' is-active' : ''}`}
                      onClick={(e) => {
                        onChangeBackground(option.value);
                        blurAfterClick(e);
                      }}
                    >
                      <span
                        className={`paper-tile-preview is-${option.value}`}
                        aria-hidden="true"
                      />
                      <span>{option.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="popover-section-title">Theme</div>
              <div className="paper-theme-row">
                <button
                  type="button"
                  className={`popover-chip${background.theme === 'light' ? ' is-active' : ''}`}
                  onClick={(e) => {
                    onChangeTheme('light');
                    blurAfterClick(e);
                  }}
                >
                  Atelier Light
                </button>
                <button
                  type="button"
                  className={`popover-chip${background.theme === 'dark' ? ' is-active' : ''}`}
                  onClick={(e) => {
                    onChangeTheme('dark');
                    blurAfterClick(e);
                  }}
                >
                  Obsidian
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="dock-util-btn is-danger is-tooltip-right"
          data-tooltip="Clear Canvas"
          aria-label="Clear Canvas"
          disabled={!hasContent}
          onClick={(e) => {
            onClear();
            setOpenPopover(null);
            blurAfterClick(e);
          }}
        >
          <svg
            className="dock-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 6h18" />
            <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          </svg>
        </button>
      </div>
    </nav>
  );
});
