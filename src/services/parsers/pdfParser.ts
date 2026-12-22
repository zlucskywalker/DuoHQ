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

// Limites seguros: mobile/iOS (canvas ~16 MP máx, memória restrita) vs desktop
const MOBILE_CANVAS_DIMENSION = 3072;
const MOBILE_CANVAS_AREA = 9_437_184;
const DESKTOP_CANVAS_DIMENSION = 4096;
const DESKTOP_CANVAS_AREA = 12_582_912;

function isConstrainedDevice(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches
    );
  } catch {
    return false;
  }
}

function clampRenderScale(
  baseWidth: number,
  baseHeight: number,
  desiredScale: number,
): number {
  const constrained = isConstrainedDevice();
  const MAX_CANVAS_DIMENSION = constrained
    ? MOBILE_CANVAS_DIMENSION
    : DESKTOP_CANVAS_DIMENSION;
  const MAX_CANVAS_AREA = constrained ? MOBILE_CANVAS_AREA : DESKTOP_CANVAS_AREA;
  let scale = desiredScale;
  const maxDimScale = Math.min(
    MAX_CANVAS_DIMENSION / Math.max(baseWidth, 1),
    MAX_CANVAS_DIMENSION / Math.max(baseHeight, 1),
  );
  if (scale > maxDimScale) {
    scale = maxDimScale;
  }
  const area = baseWidth * scale * (baseHeight * scale);
  if (area > MAX_CANVAS_AREA) {
    scale *= Math.sqrt(MAX_CANVAS_AREA / area);
  }
  return Math.max(scale, 0.1);
}

export async function parsePdfBuffer(
  buffer: ArrayBuffer,
  meta: { id: string; name: string; sizeBytes: number },
): Promise<ParsedDocument> {
  // Copia o buffer para evitar detach do ArrayBuffer original mantido em memória
  const data = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  const pdfDoc = await loadingTask.promise;
  const thumbnailCache = new Map<number, string>();
  const pendingThumbnails = new Map<number, Promise<string>>();
  let thumbnailTail: Promise<void> = Promise.resolve();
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
    zoom = 1,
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
        3,
      );

      // Supersampling mínimo 2x (nítido em monitores 1x) multiplicado pelo zoom local,
      // para que o texto continue nítido ao ampliar; limitado por clampRenderScale
      const qualityBoost = Math.max(dpr, 2) * Math.max(zoom, 1);
      const safeScale = clampRenderScale(
        baseViewport.width,
        baseViewport.height,
        fitScale * qualityBoost,
      );
      const renderViewport = page.getViewport({ scale: safeScale });

      // Renderiza em um canvas offscreen dedicado para evitar "Cannot use the same canvas"
      // e impedir flashes brancos ou quadros parciais durante resize/troca de página
      const scratch = document.createElement('canvas');
      scratch.width = Math.max(1, Math.ceil(renderViewport.width));
      scratch.height = Math.max(1, Math.ceil(renderViewport.height));

      try {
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
          return;
        }

        // Copia atomicamente para o canvas visível somente se esta ainda for a renderização mais recente
        const visibleCtx = canvas.getContext('2d');
        if (!visibleCtx) {
          throw new Error('Contexto 2D do canvas não está disponível.');
        }

        canvas.width = scratch.width;
        canvas.height = scratch.height;
        // Limpa dimensões inline para que o CSS responsivo (max-w-full max-h-full w-auto h-auto) ajuste o quadro sem cortes
        canvas.style.width = '';
        canvas.style.height = '';
        visibleCtx.clearRect(0, 0, canvas.width, canvas.height);
        visibleCtx.drawImage(scratch, 0, 0);
      } finally {
        scratch.width = 0;
        scratch.height = 0;
      }
    };

    const currentPromise = run();
    // Garante que state.tail sempre resolva para não travar chamadas futuras
    state.tail = currentPromise.catch(() => {});
    return currentPromise;
  };

  const renderPdfThumbnail = (
    pageNumber: number,
    targetWidth = 220,
  ): Promise<string> => {
    if (destroyed) return Promise.resolve('');
    const clampedPage = Math.min(Math.max(pageNumber, 1), pdfDoc.numPages);
    const cached = thumbnailCache.get(clampedPage);
    if (cached) return Promise.resolve(cached);

    const existing = pendingThumbnails.get(clampedPage);
    if (existing) return existing;

    const previousTail = thumbnailTail;
    const job = (async (): Promise<string> => {
      await previousTail.catch(() => {});
      if (destroyed) return '';

      const page = await pdfDoc.getPage(clampedPage);
      if (destroyed) return '';

      const baseViewport = page.getViewport({ scale: 1 });
      const scale = clampRenderScale(
        baseViewport.width,
        baseViewport.height,
        targetWidth / Math.max(baseViewport.width, 1),
      );
      const viewport = page.getViewport({ scale });

      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(1, Math.ceil(viewport.width));
      offscreen.height = Math.max(1, Math.ceil(viewport.height));

      try {
        const context = offscreen.getContext('2d');
        if (!context) return '';

        context.fillStyle = '#181c24';
        context.fillRect(0, 0, offscreen.width, offscreen.height);

        const renderTask = page.render({
          canvasContext: context,
          viewport,
        });
        activeTasks.add(renderTask);
        try {
          await renderTask.promise;
        } catch (error) {
          if (isRenderingCancelled(error)) {
            return '';
          }
          throw error;
        } finally {
          activeTasks.delete(renderTask);
        }

        if (destroyed) return '';
        const dataUrl = offscreen.toDataURL('image/jpeg', 0.72);
        thumbnailCache.set(clampedPage, dataUrl);
        return dataUrl;
      } finally {
        offscreen.width = 0;
        offscreen.height = 0;
      }
    })();

    pendingThumbnails.set(clampedPage, job);
    thumbnailTail = job.then(
      () => {},
      () => {},
    );
    void job.finally(() => {
      if (pendingThumbnails.get(clampedPage) === job) {
        pendingThumbnails.delete(clampedPage);
      }
    });

    return job;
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
      pendingThumbnails.clear();
      thumbnailCache.clear();
      void pdfDoc.destroy();
    },
  };
}
