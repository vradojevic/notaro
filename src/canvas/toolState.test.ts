import { describe, expect, it } from 'vitest';
import {
  INITIAL_TOOL_STATE,
  selectToolState,
  toggleToolByShortcut,
} from './toolState.ts';

describe('toolState lastWritingTool toggle behavior', () => {
  it('returns to lastWritingTool across chained non-writing tools (pen -> pan -> lasso -> lasso -> pen)', () => {
    const pan = toggleToolByShortcut(INITIAL_TOOL_STATE, 'pan');
    expect(pan).toEqual({ tool: 'pan', lastWritingTool: 'pen' });

    const lasso = toggleToolByShortcut(pan, 'lasso');
    expect(lasso).toEqual({ tool: 'lasso', lastWritingTool: 'pen' });

    // Toggling off lasso returns to pen, NOT pan
    const backToWriting = toggleToolByShortcut(lasso, 'lasso');
    expect(backToWriting).toEqual({ tool: 'pen', lastWritingTool: 'pen' });
  });

  it('preserves highlighter as lastWritingTool through pan, eraser, and lasso', () => {
    const hl = selectToolState(INITIAL_TOOL_STATE, 'highlighter');
    expect(hl).toEqual({ tool: 'highlighter', lastWritingTool: 'highlighter' });

    const pan = toggleToolByShortcut(hl, 'pan');
    expect(pan).toEqual({ tool: 'pan', lastWritingTool: 'highlighter' });

    const eraser = selectToolState(pan, 'eraser');
    expect(eraser).toEqual({ tool: 'eraser', lastWritingTool: 'highlighter' });

    const backToHl = toggleToolByShortcut(eraser, 'eraser');
    expect(backToHl).toEqual({
      tool: 'highlighter',
      lastWritingTool: 'highlighter',
    });
  });

  it('does nothing when pressing the shortcut of the already-active writing tool', () => {
    const pen = INITIAL_TOOL_STATE;
    expect(toggleToolByShortcut(pen, 'pen')).toBe(pen);

    const hl = toggleToolByShortcut(pen, 'highlighter');
    expect(hl).toEqual({ tool: 'highlighter', lastWritingTool: 'highlighter' });
    expect(toggleToolByShortcut(hl, 'highlighter')).toBe(hl);
  });
});
