import { describe, expect, it } from 'vitest';
import { StrokeHistory } from './history.ts';

interface DummyStroke {
  readonly id: string;
}

describe('StrokeHistory undo/redo stack', () => {
  it('handles add, undo, and redo cleanly', () => {
    const history = new StrokeHistory<DummyStroke>();
    const strokes: DummyStroke[] = [];

    const s1 = { id: 's1' };
    const s2 = { id: 's2' };

    strokes.push(s1);
    history.push({ type: 'add', item: s1 });
    strokes.push(s2);
    history.push({ type: 'add', item: s2 });

    expect(history.getStatus()).toEqual({ canUndo: true, canRedo: false });

    expect(history.undo(strokes)).toBe(true);
    expect(strokes).toEqual([s1]);
    expect(history.getStatus()).toEqual({ canUndo: true, canRedo: true });

    expect(history.redo(strokes)).toBe(true);
    expect(strokes).toEqual([s1, s2]);
    expect(history.getStatus()).toEqual({ canUndo: true, canRedo: false });
  });

  it('restores erased strokes in their exact original z-order', () => {
    const history = new StrokeHistory<DummyStroke>();
    const a = { id: 'a' };
    const b = { id: 'b' };
    const c = { id: 'c' };
    const d = { id: 'd' };
    const e = { id: 'e' };

    const strokes: DummyStroke[] = [a, c, e];
    history.push({
      type: 'erase',
      removed: [
        { index: 1, item: b },
        { index: 3, item: d },
      ],
    });

    expect(history.undo(strokes)).toBe(true);
    expect(strokes).toEqual([a, b, c, d, e]);

    expect(history.redo(strokes)).toBe(true);
    expect(strokes).toEqual([a, c, e]);
  });

  it('undoes and redoes clear actions and drops redo branch on new edits', () => {
    const history = new StrokeHistory<DummyStroke>();
    const s1 = { id: 's1' };
    const s2 = { id: 's2' };
    const s3 = { id: 's3' };

    const strokes: DummyStroke[] = [];
    history.push({ type: 'clear', previous: [s1, s2] });

    expect(history.undo(strokes)).toBe(true);
    expect(strokes).toEqual([s1, s2]);

    // Pushing a new action clears the redo stack
    strokes.push(s3);
    history.push({ type: 'add', item: s3 });
    expect(history.getStatus()).toEqual({ canUndo: true, canRedo: false });
  });
});
