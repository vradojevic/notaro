import { describe, expect, it } from 'vitest';
import { CanvasHistory } from './history.ts';

interface DummyStroke {
  readonly id: string;
  readonly color: string;
  readonly x: number;
}

interface DummyImage {
  readonly id: string;
  readonly x: number;
}

describe('CanvasHistory unified undo/redo stack', () => {
  it('handles add-stroke, add-image, undo, and redo cleanly', () => {
    const history = new CanvasHistory<DummyStroke, DummyImage>();
    const state = { strokes: [] as DummyStroke[], images: [] as DummyImage[] };

    const s1 = { id: 's1', color: '#000', x: 0 };
    const img1 = { id: 'img1', x: 10 };

    state.strokes.push(s1);
    history.push({ type: 'add-stroke', stroke: s1 });
    state.images.push(img1);
    history.push({ type: 'add-image', image: img1 });

    expect(history.undo(state)).toBe(true);
    expect(state.images).toEqual([]);
    expect(state.strokes).toEqual([s1]);

    expect(history.redo(state)).toBe(true);
    expect(state.images).toEqual([img1]);
  });

  it('handles transform, recolor, duplicate, and delete-selection with exact z-order', () => {
    const history = new CanvasHistory<DummyStroke, DummyImage>();
    const s1 = { id: 's1', color: '#000', x: 0 };
    const s2 = { id: 's2', color: '#000', x: 10 };
    const s1Moved = { id: 's1', color: '#000', x: 50 };
    const s1Blue = { id: 's1', color: '#2563eb', x: 50 };
    const s1Copy = { id: 's1-copy', color: '#2563eb', x: 74 };
    const img1 = { id: 'img1', x: 0 };
    const img1Moved = { id: 'img1', x: 50 };

    const state = { strokes: [s1Moved, s2], images: [img1Moved] };
    history.push({
      type: 'transform-selection',
      strokes: [{ before: s1, after: s1Moved }],
      images: [{ before: img1, after: img1Moved }],
    });

    state.strokes[0] = s1Blue;
    history.push({
      type: 'recolor-selection',
      strokes: [{ before: s1Moved, after: s1Blue }],
    });

    state.strokes.push(s1Copy);
    history.push({
      type: 'duplicate-selection',
      addedStrokes: [s1Copy],
      addedImages: [],
    });

    // Undo duplicate -> recolor -> transform
    expect(history.undo(state)).toBe(true);
    expect(state.strokes).toEqual([s1Blue, s2]);

    expect(history.undo(state)).toBe(true);
    expect(state.strokes).toEqual([s1Moved, s2]);

    expect(history.undo(state)).toBe(true);
    expect(state.strokes).toEqual([s1, s2]);
    expect(state.images).toEqual([img1]);

    // Redo transform
    expect(history.redo(state)).toBe(true);
    expect(state.strokes[0]).toEqual(s1Moved);
    expect(state.images[0]).toEqual(img1Moved);

    // Delete selection preserves exact index on undo
    state.strokes = [s2];
    state.images = [];
    history.push({
      type: 'delete-selection',
      removedStrokes: [{ index: 0, item: s1Moved }],
      removedImages: [{ index: 0, item: img1Moved }],
    });

    expect(history.undo(state)).toBe(true);
    expect(state.strokes).toEqual([s1Moved, s2]);
    expect(state.images).toEqual([img1Moved]);
  });

  it('restores both strokes and images when undoing clear', () => {
    const history = new CanvasHistory<DummyStroke, DummyImage>();
    const s1 = { id: 's1', color: '#000', x: 0 };
    const img1 = { id: 'img1', x: 5 };
    const state = { strokes: [] as DummyStroke[], images: [] as DummyImage[] };

    history.push({
      type: 'clear',
      previousStrokes: [s1],
      previousImages: [img1],
    });

    expect(history.undo(state)).toBe(true);
    expect(state.strokes).toEqual([s1]);
    expect(state.images).toEqual([img1]);
  });

  it('undoes and redoes partial area-eraser splits with exact stroke order', () => {
    const history = new CanvasHistory<DummyStroke, DummyImage>();
    const a = { id: 'a', color: '#000', x: 0 };
    const b = { id: 'b', color: '#000', x: 10 };
    const c = { id: 'c', color: '#000', x: 20 };
    const bLeft = { id: 'b-left', color: '#000', x: 8 };
    const bRight = { id: 'b-right', color: '#000', x: 12 };

    // Post-swipe state: 'a' fully erased, 'b' split into [bLeft, bRight], 'c' untouched
    const state = { strokes: [bLeft, bRight, c], images: [] as DummyImage[] };
    history.push({
      type: 'erase-strokes',
      removed: [
        { index: 0, item: a },
        { index: 1, item: b },
      ],
      added: [
        { index: 0, item: bLeft },
        { index: 1, item: bRight },
      ],
    });

    expect(history.undo(state)).toBe(true);
    expect(state.strokes).toEqual([a, b, c]);

    expect(history.redo(state)).toBe(true);
    expect(state.strokes).toEqual([bLeft, bRight, c]);
  });
});
