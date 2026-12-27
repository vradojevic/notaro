import { open, save } from '@tauri-apps/plugin-dialog';
import { readFile, writeFile } from '@tauri-apps/plugin-fs';

export interface PickedPdfFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function extractFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || 'Document.pdf';
}

function sanitizeDownloadFileName(title: string): string {
  const trimmed = title.trim().replace(/[<>:"/\\|?*]+/g, '_');
  const base = trimmed.length > 0 ? trimmed : 'Notaro_Note';
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

/**
 * Opens a local PDF file picker:
 * - Tauri desktop: native Windows file dialog via `@tauri-apps/plugin-dialog` + `readFile`.
 * - Browser dev mode: standard `<input type="file" accept=".pdf">` fallback.
 */
export async function pickLocalPdfFile(): Promise<PickedPdfFile | null> {
  if (isTauriDesktopRuntime()) {
    const selected = await open({
      title: 'Import PDF Document',
      multiple: false,
      directory: false,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });

    if (typeof selected !== 'string' || selected.length === 0) {
      return null;
    }

    const bytes = await readFile(selected);
    return {
      name: extractFileName(selected),
      bytes,
    };
  }

  // Browser fallback when running `npm run dev` outside Tauri
  return new Promise<PickedPdfFile | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.style.display = 'none';

    let settled = false;
    const finish = (result: PickedPdfFile | null) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(result);
    };

    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      void file
        .arrayBuffer()
        .then((buf) => finish({ name: file.name, bytes: new Uint8Array(buf) }))
        .catch(() => finish(null));
    });

    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * Saves an exported PDF byte array locally:
 * - Tauri desktop: native Windows save dialog via `@tauri-apps/plugin-dialog` + `writeFile`.
 * - Browser dev mode: Blob download fallback.
 * Returns `true` if saved, or `false` if the user cancelled the dialog.
 */
export async function saveLocalPdfFile(
  suggestedTitle: string,
  bytes: Uint8Array,
): Promise<boolean> {
  const fileName = sanitizeDownloadFileName(suggestedTitle);

  if (isTauriDesktopRuntime()) {
    const targetPath = await save({
      title: 'Export Note as PDF',
      defaultPath: fileName,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });

    if (typeof targetPath !== 'string' || targetPath.length === 0) {
      return false;
    }

    await writeFile(targetPath, bytes);
    return true;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
