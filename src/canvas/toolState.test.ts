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

    const backToWriting = toggleToolByShortcut(lasso, 'lasso');
    expect(backToWriting).toEqual({ tool: 'pen', lastWritingTool: 'pen' });
  });

  it('preserves fountain pen as lastWritingTool through pan, eraser, and lasso', () => {
    const fountain = toggleToolByShortcut(INITIAL_TOOL_STATE, 'fountain');
    expect(fountain).toEqual({ tool: 'fountain', lastWritingTool: 'fountain' });

    const pan = toggleToolByShortcut(fountain, 'pan');
    expect(pan).toEqual({ tool: 'pan', lastWritingTool: 'fountain' });

    const lasso = toggleToolByShortcut(pan, 'lasso');
    expect(lasso).toEqual({ tool: 'lasso', lastWritingTool: 'fountain' });

    const backToFountain = toggleToolByShortcut(lasso, 'lasso');
    expect(backToFountain).toEqual({
      tool: 'fountain',
      lastWritingTool: 'fountain',
    });
  });

  it('preserves highlighter as lastWritingTool through pan and eraser', () => {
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

  it('toggles shape tool back to lastWritingTool on re-press', () => {
    const fountain = toggleToolByShortcut(INITIAL_TOOL_STATE, 'fountain');
    const shape = toggleToolByShortcut(fountain, 'shape');
    expect(shape).toEqual({ tool: 'shape', lastWritingTool: 'fountain' });

    const back = toggleToolByShortcut(shape, 'shape');
    expect(back).toEqual({ tool: 'fountain', lastWritingTool: 'fountain' });
  });

  it('does nothing when pressing the shortcut of the already-active writing tool', () => {
    const pen = INITIAL_TOOL_STATE;
    expect(toggleToolByShortcut(pen, 'pen')).toBe(pen);

    const fountain = toggleToolByShortcut(pen, 'fountain');
    expect(toggleToolByShortcut(fountain, 'fountain')).toBe(fountain);

    const hl = toggleToolByShortcut(fountain, 'highlighter');
    expect(toggleToolByShortcut(hl, 'highlighter')).toBe(hl);
  });
});
