import * as pdfjsLib from 'pdfjs-dist';
import type { RenderTask } from 'pdfjs-dist/types/src/display/api';
import type { ParsedDocument } from './types';

// Worker empacotado localmente pelo Vite (sem CDN externo — compatível com GitHub Pages e Capacitor WebView)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface CanvasRenderState {
  token: number;
  activeTask: RenderTask | null;
  tail: Promise<void>;
}

function isRenderingCancelled(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'RenderingCancelledException' ||
      error.message.includes('Rendering cancelled'))
  );
}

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
  const canvasStates = new WeakMap<HTMLCanvasElement, CanvasRenderState>();
  const activeTasks = new Set<RenderTask>();
  let destroyed = false;

  const getCanvasState = (canvas: HTMLCanvasElement): CanvasRenderState => {
    let state = canvasStates.get(canvas);
    if (!state) {
      state = { token: 0, activeTask: null, tail: Promise.resolve() };
      canvasStates.set(canvas, state);
    }
    return state;
  };

  const renderPdfPage = (
    pageNumber: number,
    canvas: HTMLCanvasElement,
    containerWidth: number,
    containerHeight: number,
  ): Promise<void> => {
    if (destroyed) return Promise.resolve();
    const clampedPage = Math.min(Math.max(pageNumber, 1), pdfDoc.numPages);
    const state = getCanvasState(canvas);
    const myToken = ++state.token;

    // Cancela imediatamente qualquer renderização anterior neste mesmo canvas
    if (state.activeTask) {
      try {
        state.activeTask.cancel();
      } catch {
        // Ignora erro caso a tarefa já tenha sido finalizada
      }
    }

    const previousTail = state.tail;

    const run = async (): Promise<void> => {
      await previousTail.catch(() => {
        // Ignora falhas da renderização anterior já substituída
      });

      if (destroyed || state.token !== myToken) return;

      const page = await pdfDoc.getPage(clampedPage);
      if (destroyed || state.token !== myToken) return;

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

      // Renderiza em um canvas offscreen dedicado para evitar "Cannot use the same canvas"
      // e impedir flashes brancos ou quadros parciais durante resize/troca de página
      const scratch = document.createElement('canvas');
      scratch.width = Math.ceil(renderViewport.width);
      scratch.height = Math.ceil(renderViewport.height);
      const scratchCtx = scratch.getContext('2d');
      if (!scratchCtx) {
        throw new Error('Contexto 2D do canvas não está disponível.');
      }

      const renderTask = page.render({
        canvasContext: scratchCtx,
        viewport: renderViewport,
      });
      state.activeTask = renderTask;
      activeTasks.add(renderTask);

      try {
        await renderTask.promise;
      } catch (error) {
        if (isRenderingCancelled(error)) {
          return;
        }
        throw error;
      } finally {
        activeTasks.delete(renderTask);
        if (state.activeTask === renderTask) {
          state.activeTask = null;
        }
      }

      if (destroyed || state.token !== myToken) {
        scratch.width = 0;
        scratch.height = 0;
        return;
      }

      // Copia atomicamente para o canvas visível somente se esta ainda for a renderização mais recente
      const visibleCtx = canvas.getContext('2d');
      if (!visibleCtx) {
        scratch.width = 0;
        scratch.height = 0;
        throw new Error('Contexto 2D do canvas não está disponível.');
      }

      canvas.width = scratch.width;
      canvas.height = scratch.height;
      canvas.style.width = `${Math.floor(baseViewport.width * fitScale)}px`;
      canvas.style.height = `${Math.floor(baseViewport.height * fitScale)}px`;
      visibleCtx.clearRect(0, 0, canvas.width, canvas.height);
      visibleCtx.drawImage(scratch, 0, 0);

      scratch.width = 0;
      scratch.height = 0;
    };

    const currentPromise = run();
    // Garante que state.tail sempre resolva para não travar chamadas futuras
    state.tail = currentPromise.catch(() => {});
    return currentPromise;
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
      for (const task of activeTasks) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
      activeTasks.clear();
      thumbnailCache.clear();
      void pdfDoc.destroy();
    },
  };
}
