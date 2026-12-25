import { memo, useEffect, useRef, useState, type ChangeEvent, type MouseEvent } from 'react';
import {
  COLOR_PRESETS,
  HIGHLIGHTER_SIZE_PRESETS,
  HIGHLIGHTER_SIZE_RANGE,
  PEN_SIZE_PRESETS,
  PEN_SIZE_RANGE,
  resolveInkDisplayColor,
} from '../canvas/stroke.ts';
import type {
  CanvasBackground,
  HistoryStatus,
  InkTool,
  NoteBackground,
  PaperTheme,
  ToolMode,
} from '../canvas/types.ts';

import type { ShortcutMap } from '../settings/shortcuts.ts';

interface FloatingToolbarProps {
  tool: ToolMode;
  activeInkTool: InkTool;
  inkColor: string;
  inkSize: number;
  background: NoteBackground;
  history: HistoryStatus;
  shortcuts: ShortcutMap;
  isSpacePanning: boolean;
  hasContent: boolean;
  onSelectTool: (tool: ToolMode) => void;
  onSelectColor: (color: string) => void;
  onSelectSize: (size: number) => void;
  onChangeBackground: (pattern: CanvasBackground) => void;
  onChangeTheme: (theme: PaperTheme) => void;
  onInsertImageFile: (file: File) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onResetView: () => void;
}

type OpenPopover = 'size' | 'paper' | null;

const BACKGROUND_OPTIONS: readonly {
  readonly value: CanvasBackground;
  readonly label: string;
}[] = [
  { value: 'blank', label: 'Blank' },
  { value: 'dot-grid', label: 'Dot Grid' },
  { value: 'square-grid', label: 'Square Grid' },
  { value: 'ruled-lines', label: 'Ruled Lines' },
];

function blurAfterClick(event: MouseEvent<HTMLButtonElement>): void {
  event.currentTarget.blur();
}

export const FloatingToolbar = memo(function FloatingToolbar({
  tool,
  activeInkTool,
  inkColor,
  inkSize,
  background,
  history,
  shortcuts,
  isSpacePanning,
  hasContent,
  onSelectTool,
  onSelectColor,
  onSelectSize,
  onChangeBackground,
  onChangeTheme,
  onInsertImageFile,
  onUndo,
  onRedo,
  onClear,
  onResetView,
}: FloatingToolbarProps) {
  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const toolbarRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (openPopover === null) {
      return;
    }

    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (
        toolbarRef.current &&
        event.target instanceof Node &&
        !toolbarRef.current.contains(event.target)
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
  const highlighterActive = tool === 'highlighter' && !isSpacePanning;
  const eraserActive = tool === 'eraser' && !isSpacePanning;
  const lassoActive = tool === 'lasso' && !isSpacePanning;
  const panActive = tool === 'pan' || isSpacePanning;

  const sizePresets =
    activeInkTool === 'highlighter' ? HIGHLIGHTER_SIZE_PRESETS : PEN_SIZE_PRESETS;
  const sizeRange =
    activeInkTool === 'highlighter' ? HIGHLIGHTER_SIZE_RANGE : PEN_SIZE_RANGE;

  const togglePopover = (target: Exclude<OpenPopover, null>) => {
    setOpenPopover((prev) => (prev === target ? null : target));
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      onInsertImageFile(file);
    }
    // Reset input so inserting the same file twice works cleanly
    event.target.value = '';
  };

  return (
    <nav
      ref={toolbarRef}
      className="floating-toolbar"
      aria-label="Canvas tools"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only-file-input"
        aria-label="Insert image file"
        onChange={handleFileChange}
      />

      {/* Primary tools */}
      <button
        type="button"
        className={`toolbar-btn${penActive ? ' is-active' : ''}`}
        title={shortcuts['tool.pen'] ? `Pen tool (${shortcuts['tool.pen']})` : 'Pen tool'}
        aria-pressed={penActive}
        onClick={(e) => {
          onSelectTool('pen');
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
        <span>Pen</span>
      </button>

      <button
        type="button"
        className={`toolbar-btn${highlighterActive ? ' is-active' : ''}`}
        title={shortcuts['tool.highlighter'] ? `Highlighter tool (${shortcuts['tool.highlighter']})` : 'Highlighter tool'}
        aria-pressed={highlighterActive}
        onClick={(e) => {
          onSelectTool('highlighter');
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m9 11-6 6v3h9l3-3" />
          <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
        </svg>
        <span>Highlighter</span>
      </button>

      <button
        type="button"
        className={`toolbar-btn${eraserActive ? ' is-active' : ''}`}
        title={shortcuts['tool.eraser'] ? `Stroke Eraser (${shortcuts['tool.eraser']})` : 'Stroke Eraser'}
        aria-pressed={eraserActive}
        onClick={(e) => {
          onSelectTool('eraser');
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
          <path d="M22 21H7" />
          <path d="m5 11 9 9" />
        </svg>
        <span>Eraser</span>
      </button>

      <button
        type="button"
        className={`toolbar-btn${lassoActive ? ' is-active' : ''}`}
        title={shortcuts['tool.lasso'] ? `Lasso Selection (${shortcuts['tool.lasso']})` : 'Lasso Selection'}
        aria-pressed={lassoActive}
        onClick={(e) => {
          onSelectTool('lasso');
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M7 22a5 5 0 0 1-2-4" />
          <path d="M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1" />
          <path d="M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z" />
        </svg>
        <span>Lasso</span>
      </button>

      <button
        type="button"
        className={`toolbar-btn toolbar-btn-icon${panActive ? ' is-active' : ''}`}
        title={shortcuts['tool.pan'] ? `Pan tool (${shortcuts['tool.pan']} to toggle, or hold Space)` : 'Pan tool (hold Space)'}
        aria-label="Pan"
        aria-pressed={panActive}
        onClick={(e) => {
          onSelectTool('pan');
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 11V6a2 2 0 0 0-4 0v4" />
          <path d="M14 10V4a2 2 0 0 0-4 0v6" />
          <path d="M10 10.5V6a2 2 0 0 0-4 0v8" />
          <path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.4L3.3 16a2 2 0 0 1 2.9-2.7L6 13" />
        </svg>
      </button>

      <span className="toolbar-divider" aria-hidden="true" />

      {/* Undo / Redo */}
      <button
        type="button"
        className="toolbar-btn toolbar-btn-icon"
        title={shortcuts['action.undo'] ? `Undo (${shortcuts['action.undo']})` : 'Undo'}
        aria-label="Undo"
        disabled={!history.canUndo}
        onClick={(e) => {
          onUndo();
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11" />
        </svg>
      </button>

      <button
        type="button"
        className="toolbar-btn toolbar-btn-icon"
        title={shortcuts['action.redo'] ? `Redo (${shortcuts['action.redo']})` : 'Redo'}
        aria-label="Redo"
        disabled={!history.canRedo}
        onClick={(e) => {
          onRedo();
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13" />
        </svg>
      </button>

      <span className="toolbar-divider" aria-hidden="true" />

      {/* 6 preset colors */}
      <div className="color-swatches" role="group" aria-label="Stroke color">
        {COLOR_PRESETS.map((preset) => {
          const isSelected = inkColor.toLowerCase() === preset.value.toLowerCase();
          return (
            <button
              key={preset.value}
              type="button"
              className={`color-swatch${isSelected ? ' is-selected' : ''}`}
              title={preset.name}
              aria-label={`Color ${preset.name}`}
              aria-pressed={isSelected}
              onClick={(e) => {
                onSelectColor(preset.value);
                blurAfterClick(e);
              }}
            >
              <span
                className="color-swatch-dot"
                style={{ backgroundColor: preset.value }}
              />
            </button>
          );
        })}
      </div>

      {/* Stroke thickness selector popover */}
      <div className="toolbar-popover-anchor">
        <button
          type="button"
          className={`toolbar-btn${openPopover === 'size' ? ' is-open' : ''}`}
          title="Stroke thickness"
          aria-expanded={openPopover === 'size'}
          onClick={(e) => {
            togglePopover('size');
            blurAfterClick(e);
          }}
        >
          <span
            className="size-preview-dot"
            style={{
              width: `${Math.max(5, Math.min(14, inkSize * 0.65))}px`,
              height: `${Math.max(5, Math.min(14, inkSize * 0.65))}px`,
              backgroundColor: resolveInkDisplayColor(inkColor, background.theme),
              opacity: activeInkTool === 'highlighter' ? 0.55 : 1,
            }}
          />
          <span className="toolbar-size-label">{inkSize}px</span>
        </button>

        {openPopover === 'size' && (
          <div className="toolbar-popover" role="dialog" aria-label="Thickness">
            <div className="popover-section-title">
              {activeInkTool === 'highlighter' ? 'Highlighter Size' : 'Pen Size'}
            </div>
            <div className="size-preset-row">
              {sizePresets.map((presetSize, idx) => {
                const labels = ['S', 'M', 'L'] as const;
                const isSelected = Math.abs(inkSize - presetSize) < 0.01;
                return (
                  <button
                    key={presetSize}
                    type="button"
                    className={`popover-chip${isSelected ? ' is-active' : ''}`}
                    onClick={(e) => {
                      onSelectSize(presetSize);
                      blurAfterClick(e);
                    }}
                  >
                    <span>{labels[idx] ?? presetSize}</span>
                    <span className="popover-chip-sub">{presetSize}px</span>
                  </button>
                );
              })}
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
              <span className="size-slider-value">{inkSize}</span>
            </label>
          </div>
        )}
      </div>

      <span className="toolbar-divider" aria-hidden="true" />

      {/* Insert Image */}
      <button
        type="button"
        className="toolbar-btn toolbar-btn-icon"
        title="Insert Image (PNG/JPG/WebP or Ctrl+V)"
        aria-label="Insert Image"
        onClick={(e) => {
          setOpenPopover(null);
          fileInputRef.current?.click();
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="9" cy="9" r="2" />
          <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
        </svg>
      </button>

      {/* Paper background & theme popover */}
      <div className="toolbar-popover-anchor">
        <button
          type="button"
          className={`toolbar-btn${openPopover === 'paper' ? ' is-open' : ''}`}
          title="Paper background and theme"
          aria-expanded={openPopover === 'paper'}
          onClick={(e) => {
            togglePopover('paper');
            blurAfterClick(e);
          }}
        >
          <svg
            className="toolbar-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M3 9h18" />
            <path d="M3 15h18" />
            <path d="M9 3v18" />
            <path d="M15 3v18" />
          </svg>
          <span>Paper</span>
        </button>

        {openPopover === 'paper' && (
          <div className="toolbar-popover toolbar-popover-paper" role="dialog" aria-label="Paper settings">
            <div className="popover-section-title">Background Pattern</div>
            <div className="paper-pattern-grid">
              {BACKGROUND_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`popover-chip${background.pattern === option.value ? ' is-active' : ''}`}
                  onClick={(e) => {
                    onChangeBackground(option.value);
                    blurAfterClick(e);
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="popover-section-title">Paper Theme</div>
            <div className="paper-theme-row">
              <button
                type="button"
                className={`popover-chip${background.theme === 'light' ? ' is-active' : ''}`}
                onClick={(e) => {
                  onChangeTheme('light');
                  blurAfterClick(e);
                }}
              >
                Light
              </button>
              <button
                type="button"
                className={`popover-chip${background.theme === 'dark' ? ' is-active' : ''}`}
                onClick={(e) => {
                  onChangeTheme('dark');
                  blurAfterClick(e);
                }}
              >
                Dark
              </button>
            </div>
          </div>
        )}
      </div>

      <span className="toolbar-divider" aria-hidden="true" />

      {/* Clear & Reset View */}
      <button
        type="button"
        className="toolbar-btn toolbar-btn-icon"
        title="Clear canvas"
        aria-label="Clear"
        disabled={!hasContent}
        onClick={(e) => {
          onClear();
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 6h18" />
          <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
        </svg>
      </button>

      <button
        type="button"
        className="toolbar-btn toolbar-btn-icon"
        title={shortcuts['action.resetView'] ? `Reset View to 100% (${shortcuts['action.resetView']})` : 'Reset View to 100%'}
        aria-label="Reset View"
        onClick={(e) => {
          onResetView();
          setOpenPopover(null);
          blurAfterClick(e);
        }}
      >
        <svg
          className="toolbar-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      </button>
    </nav>
  );
});
