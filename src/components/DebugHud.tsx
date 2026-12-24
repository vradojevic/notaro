import { memo } from 'react';
import type { DebugTelemetry } from '../canvas/types.ts';

interface DebugHudProps {
  telemetry: DebugTelemetry;
}

export const DebugHud = memo(function DebugHud({ telemetry }: DebugHudProps) {
  const pressurePercent = Math.round(telemetry.pressure * 100);
  const isPen = telemetry.pointerType === 'pen';

  return (
    <aside className="debug-hud" aria-label="Live pointer telemetry">
      <div className="debug-row">
        <span className="debug-label">pointerType</span>
        <span className={`debug-badge${isPen ? ' is-pen' : ''}`}>
          {telemetry.pointerType}
        </span>
      </div>

      <div className="debug-row">
        <span className="debug-label">pressure</span>
        <div className="debug-pressure-group">
          <div className="debug-pressure-track" aria-hidden="true">
            <div
              className="debug-pressure-fill"
              style={{ width: `${pressurePercent}%` }}
            />
          </div>
          <span className="debug-value">{telemetry.pressure.toFixed(3)}</span>
        </div>
      </div>

      <div className="debug-row">
        <span className="debug-label">zoom</span>
        <span className="debug-value">{telemetry.zoomPercent}%</span>
      </div>

      <div className="debug-row">
        <span className="debug-label">strokes</span>
        <span className="debug-value">{telemetry.strokeCount}</span>
      </div>

      <div className="debug-row">
        <span className="debug-label">events</span>
        <span className="debug-value debug-muted">{telemetry.eventSource}</span>
      </div>
    </aside>
  );
});
