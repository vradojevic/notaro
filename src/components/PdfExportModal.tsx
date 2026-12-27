import { memo, useEffect, useState } from 'react';
import type { PdfExportOptions } from '../canvas/pdfExport.ts';
import type { StandardPdfExportLayout } from '../canvas/pdfLayout.ts';

interface PdfExportModalProps {
  isOpen: boolean;
  noteTitle: string;
  hasPdfBackground: boolean;
  pdfPageCount: number;
  isExporting: boolean;
  errorMessage: string | null;
  onExport: (options: PdfExportOptions) => void;
  onClose: () => void;
}

export const PdfExportModal = memo(function PdfExportModal({
  isOpen,
  noteTitle,
  hasPdfBackground,
  pdfPageCount,
  isExporting,
  errorMessage,
  onExport,
  onClose,
}: PdfExportModalProps) {
  const [layout, setLayout] = useState<StandardPdfExportLayout>('fit');
  const [includeBackground, setIncludeBackground] = useState<boolean>(true);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isExporting) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isExporting, isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !isExporting) {
          onClose();
        }
      }}
    >
      <section
        className="pdf-export-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Export Note as PDF"
      >
        <div className="pdf-export-header">
          <div>
            <h2 className="prefs-content-title">Export PDF</h2>
            <p className="settings-pref-hint">{noteTitle}</p>
          </div>
          <button
            type="button"
            className="topbar-icon-btn"
            aria-label="Close export dialog"
            disabled={isExporting}
            onClick={onClose}
          >
            <svg
              className="topbar-icon"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </button>
        </div>

        <div className="pdf-export-body">
          {hasPdfBackground ? (
            <div className="prefs-info-card">
              <span className="prefs-card-title">
                Original PDF + Vector Annotations ({pdfPageCount}{' '}
                {pdfPageCount === 1 ? 'page' : 'pages'})
              </span>
              <span className="settings-pref-hint">
                Exports directly onto the original local PDF pages so printed
                text stays razor-sharp, with your strokes, highlights, and
                images overlaid in exact alignment.
              </span>
            </div>
          ) : (
            <>
              <div className="prefs-card">
                <span className="prefs-card-title">Page Layout</span>
                <div className="paper-theme-row" role="group" aria-label="Page layout">
                  <button
                    type="button"
                    className={`popover-chip${layout === 'fit' ? ' is-active' : ''}`}
                    aria-pressed={layout === 'fit'}
                    disabled={isExporting}
                    onClick={() => setLayout('fit')}
                  >
                    Fit to Content
                  </button>
                  <button
                    type="button"
                    className={`popover-chip${layout === 'a4' ? ' is-active' : ''}`}
                    aria-pressed={layout === 'a4'}
                    disabled={isExporting}
                    onClick={() => setLayout('a4')}
                  >
                    A4 Multi-page
                  </button>
                </div>
                <span className="settings-pref-hint">
                  {layout === 'fit'
                    ? 'Single clean page sized tightly around your notes and diagrams.'
                    : 'Splits tall notes across standard A4 pages for printing.'}
                </span>
              </div>

              <div className="prefs-card">
                <div className="popover-toggle-row">
                  <div className="prefs-card-copy">
                    <span className="prefs-card-title">
                      Include paper background &amp; grid
                    </span>
                    <span className="settings-pref-hint">
                      Turn off for clean white print-ready paper without lines
                      or dots.
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={includeBackground}
                    aria-label="Include paper background and grid"
                    disabled={isExporting}
                    className={`toggle-switch${includeBackground ? ' is-on' : ''}`}
                    onClick={() => setIncludeBackground((prev) => !prev)}
                  >
                    <span className="toggle-switch-thumb" />
                  </button>
                </div>
              </div>
            </>
          )}

          {errorMessage && (
            <div className="settings-notice is-error" role="alert">
              {errorMessage}
            </div>
          )}
        </div>

        <div className="pdf-export-footer">
          <button
            type="button"
            className="popover-chip"
            disabled={isExporting}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="pdf-export-primary-btn"
            disabled={isExporting}
            onClick={() => onExport({ layout, includeBackground })}
          >
            {isExporting ? 'Exporting…' : 'Export PDF'}
          </button>
        </div>
      </section>
    </div>
  );
});
