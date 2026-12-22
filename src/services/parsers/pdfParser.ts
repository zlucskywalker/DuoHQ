import * as pdfjsLib from 'pdfjs-dist';
import type { RenderTask } from 'pdfjs-dist/types/src/display/api';
import type { ParsedDocument } from './types';

// Worker empacotado localmente pelo Vite (sem CDN externo — compatível com GitHub Pages e Capacitor WebView)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  meta: { id: string; name: string; sizeBytes: number },
): Promise<ParsedDocument> {
  // Copia o buffer para evitar detach do ArrayBuffer original mantido pelo Host para envio P2P
  const data = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  const pdfDoc = await loadingTask.promise;
  const thumbnailCache = new Map<number, string>();
  const activeCanvasTasks = new WeakMap<HTMLCanvasElement, RenderTask>();
  let destroyed = false;

  const renderPdfPage = async (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    containerWidth: number,
    containerHeight: number,
  ): Promise<void> => {
    if (destroyed) return;
    const clampedPage = Math.min(Math.max(pageNumber, 1), pdfDoc.numPages);

    const existingTask = activeCanvasTasks.get(canvas);
    if (existingTask) {
      try {
        existingTask.cancel();
      } catch {
        // Ignore cancellation errors from completed renders
      }
      activeCanvasTasks.delete(canvas);
    }

    const page = await pdfDoc.getPage(clampedPage);
    if (destroyed) return;

    const baseViewport = page.getViewport({ scale: 1 });
    const safeWidth = Math.max(containerWidth, 280);
    const safeHeight = Math.max(containerHeight, 320);

    const fitScale = Math.min(
      safeWidth / baseViewport.width,
      safeHeight / baseViewport.height,
    );
    const dpr = Math.min(
      typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      2.5,
    );

    // Garante boa nitidez mesmo com pinch-to-zoom local até ~2.5x
    const qualityBoost = Math.max(dpr, 1.5);
    const renderViewport = page.getViewport({ scale: fitScale * qualityBoost });

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Contexto 2D do canvas não está disponível.');
    }

    canvas.width = Math.ceil(renderViewport.width);
    canvas.height = Math.ceil(renderViewport.height);
    canvas.style.width = `${Math.floor(baseViewport.width * fitScale)}px`;
    canvas.style.height = `${Math.floor(baseViewport.height * fitScale)}px`;

    const renderTask = page.render({
      canvasContext: context,
      viewport: renderViewport,
    });
    activeCanvasTasks.set(canvas, renderTask);

    try {
      await renderTask.promise;
    } catch (error) {
      if (
        error instanceof Error &&
        (error.name === 'RenderingCancelledException' ||
          error.message.includes('Rendering cancelled'))
      ) {
        return;
      }
      throw error;
    } finally {
      if (activeCanvasTasks.get(canvas) === renderTask) {
        activeCanvasTasks.delete(canvas);
      }
    }
  };

  const renderPdfThumbnail = async (
    pageNumber: number,
    targetWidth = 220,
  ): Promise<string> => {
    if (destroyed) return '';
    const clampedPage = Math.min(Math.max(pageNumber, 1), pdfDoc.numPages);
    const cached = thumbnailCache.get(clampedPage);
    if (cached) return cached;

    const page = await pdfDoc.getPage(clampedPage);
    if (destroyed) return '';

    const baseViewport = page.getViewport({ scale: 1 });
    const scale = targetWidth / baseViewport.width;
    const viewport = page.getViewport({ scale });

    const offscreen = document.createElement('canvas');
    offscreen.width = Math.max(1, Math.ceil(viewport.width));
    offscreen.height = Math.max(1, Math.ceil(viewport.height));
    const context = offscreen.getContext('2d');
    if (!context) return '';

    context.fillStyle = '#181c24';
    context.fillRect(0, 0, offscreen.width, offscreen.height);

    await page.render({
      canvasContext: context,
      viewport,
    }).promise;

    const dataUrl = offscreen.toDataURL('image/jpeg', 0.72);
    if (!destroyed) {
      thumbnailCache.set(clampedPage, dataUrl);
    }
    return dataUrl;
  };

  return {
    id: meta.id,
    name: meta.name,
    format: 'pdf',
    mimeType: 'application/pdf',
    totalPages: pdfDoc.numPages,
    sizeBytes: meta.sizeBytes,
    renderPdfPage,
    renderPdfThumbnail,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      thumbnailCache.clear();
      void pdfDoc.destroy();
    },
  };
}
