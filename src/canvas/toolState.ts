import type { InkTool, ToolMode } from './types.ts';

export interface ToolSelectionState {
  readonly tool: ToolMode;
  readonly lastWritingTool: InkTool;
}

export const INITIAL_TOOL_STATE: ToolSelectionState = {
  tool: 'pen',
  lastWritingTool: 'pen',
};

export function isWritingTool(tool: ToolMode): tool is InkTool {
  return tool === 'pen' || tool === 'fountain' || tool === 'highlighter';
}

/**
 * Transitions to an explicitly chosen tool (e.g. clicking a toolbar button).
 * Updates `lastWritingTool` only when switching to `'pen'`, `'fountain'`, or `'highlighter'`.
 */
export function selectToolState(
  state: ToolSelectionState,
  nextTool: ToolMode,
): ToolSelectionState {
  const lastWritingTool = isWritingTool(nextTool)
    ? nextTool
    : state.lastWritingTool;

  if (nextTool === state.tool && lastWritingTool === state.lastWritingTool) {
    return state;
  }

  return {
    tool: nextTool,
    lastWritingTool,
  };
}

/**
 * Toggle behavior for keyboard tool shortcuts backed by `lastWritingTool`:
 * - Pressing `'pen'`, `'fountain'`, or `'highlighter'` activates it and updates
 *   `lastWritingTool` (no-op if it is already active).
 * - Pressing a non-writing tool (`'pan'`, `'lasso'`, `'eraser'`) switches to it
 *   without modifying `lastWritingTool`.
 * - Pressing the shortcut of the already-active non-writing tool returns to
 *   `lastWritingTool`.
 */
export function toggleToolByShortcut(
  state: ToolSelectionState,
  targetTool: ToolMode,
): ToolSelectionState {
  if (isWritingTool(targetTool)) {
    if (state.tool === targetTool && state.lastWritingTool === targetTool) {
      return state;
    }
    return {
      tool: targetTool,
      lastWritingTool: targetTool,
    };
  }

  if (state.tool === targetTool) {
    return {
      tool: state.lastWritingTool,
      lastWritingTool: state.lastWritingTool,
    };
  }

  return {
    tool: targetTool,
    lastWritingTool: state.lastWritingTool,
  };
}
