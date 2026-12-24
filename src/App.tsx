import { useCallback, useRef, useState } from 'react';
import {
  CanvasViewport,
  type CanvasViewportHandle,
} from './canvas/CanvasViewport.tsx';
import type { DebugTelemetry, ToolMode } from './canvas/types.ts';
import { DebugHud } from './components/DebugHud.tsx';
import { FloatingToolbar } from './components/FloatingToolbar.tsx';

const INITIAL_TELEMETRY: DebugTelemetry = {
  pointerType: 'idle',
  pressure: 0,
  zoomPercent: 100,
  strokeCount: 0,
  eventSource: 'idle',
  isSpacePanning: false,
};

export function App() {
  const viewportRef = useRef<CanvasViewportHandle | null>(null);
  const [tool, setTool] = useState<ToolMode>('pen');
  const [telemetry, setTelemetry] = useState<DebugTelemetry>(INITIAL_TELEMETRY);

  const handleClear = useCallback(() => {
    viewportRef.current?.clear();
  }, []);

  const handleResetView = useCallback(() => {
    viewportRef.current?.resetView();
  }, []);

  return (
    <main className="app-shell">
      <CanvasViewport
        ref={viewportRef}
        tool={tool}
        onSelectTool={setTool}
        onTelemetryChange={setTelemetry}
      />

      <FloatingToolbar
        tool={tool}
        isSpacePanning={telemetry.isSpacePanning}
        strokeCount={telemetry.strokeCount}
        onSelectTool={setTool}
        onClear={handleClear}
        onResetView={handleResetView}
      />

      <DebugHud telemetry={telemetry} />
    </main>
  );
}

export default App;
