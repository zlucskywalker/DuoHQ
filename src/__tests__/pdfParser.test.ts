import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cancelledTasks: number[] = [];
let nextTaskId = 1;
const activeContexts = new Set<CanvasRenderingContext2D>();
const createdCanvases: Array<{
  width: number;
  height: number;
  style: { width: string; height: string };
}> = [];
const drawnDimensions: Array<{ width: number; height: number; sourceWidth: number; sourceHeight: number }> = [];
const renderedThumbPages: number[] = [];
let mockPageBaseWidth = 600;
let mockPageBaseHeight = 800;

vi.mock('pdfjs-dist', () => {
  return {
    GlobalWorkerOptions: { workerSrc: '' },
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 5,
        destroy: vi.fn(),
        getPage: async (pageNum: number) => {
          // Simula latência assíncrona variável entre páginas
          await new Promise((resolve) => setTimeout(resolve, pageNum === 1 ? 15 : 5));
          return {
            getViewport: ({ scale }: { scale: number }) => ({
              width: mockPageBaseWidth * scale,
              height: mockPageBaseHeight * scale,
            }),
            render: ({
              canvasContext,
              viewport,
            }: {
              canvasContext: CanvasRenderingContext2D;
              viewport: { width: number; height: number };
            }) => {
              const taskId = nextTaskId++;
              if (viewport.width <= 300) {
                renderedThumbPages.push(pageNum);
              }
              if (activeContexts.has(canvasContext)) {
                throw new Error(
                  'Cannot use the same canvas during multiple render() operations. Use different canvas or ensure previous operations were cancelled or completed.',
                );
              }
              activeContexts.add(canvasContext);

              let rejectFn: ((err: Error) => void) | null = null;
              let timer: ReturnType<typeof setTimeout> | null = null;
              let settled = false;

              const promise = new Promise<void>((resolve, reject) => {
                rejectFn = reject;
                timer = setTimeout(() => {
                  if (settled) return;
                  settled = true;
                  activeContexts.delete(canvasContext);
                  resolve();
                }, 25);
              });

              return {
                promise,
                cancel: () => {
                  if (settled) return;
                  settled = true;
                  cancelledTasks.push(taskId);
                  if (timer) clearTimeout(timer);
                  activeContexts.delete(canvasContext);
                  const err = new Error('Rendering cancelled');
                  err.name = 'RenderingCancelledException';
                  rejectFn?.(err);
                },
              };
            },
          };
        },
      }),
    }),
  };
});

function createFakeCanvas(track = false) {
  const ctx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    fillStyle: '',
    drawImage: vi.fn((source: { width: number; height: number }) => {
      drawnDimensions.push({
        width: canvas.width,
        height: canvas.height,
        sourceWidth: source.width,
        sourceHeight: source.height,
      });
    }),
  } as unknown as CanvasRenderingContext2D;

  const canvas = {
    width: 0,
    height: 0,
    style: { width: '', height: '' },
    getContext: vi.fn(() => ctx),
    toDataURL: vi.fn(() => 'data:image/jpeg;base64,abc'),
  };

  if (track) {
    createdCanvases.push(canvas);
  }

  return canvas as unknown as HTMLCanvasElement;
}

describe('pdfParser concurrency safety', () => {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    cancelledTasks.length = 0;
    drawnDimensions.length = 0;
    createdCanvases.length = 0;
    renderedThumbPages.length = 0;
    activeContexts.clear();
    nextTaskId = 1;
    mockPageBaseWidth = 600;
    mockPageBaseHeight = 800;

    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag === 'canvas') return createFakeCanvas(true);
        throw new Error(`Unexpected element: ${tag}`);
      },
    });
    vi.stubGlobal('window', { devicePixelRatio: 1 });
  });

  afterEach(() => {
    if (originalDocument === undefined) {
      vi.stubGlobal('document', undefined);
    } else {
      vi.stubGlobal('document', originalDocument);
    }
    if (originalWindow === undefined) {
      vi.stubGlobal('window', undefined);
    } else {
      vi.stubGlobal('window', originalWindow);
    }
  });

  it('serializes overlapping renders via offscreen canvas, clears inline sizes, and zeroes scratch buffers', async () => {
    const { parsePdfBuffer } = await import('@/services/parsers/pdfParser');
    const doc = await parsePdfBuffer(new ArrayBuffer(16), {
      id: 'pdf-test',
      name: 'Guerras Secretas #09.pdf',
      sizeBytes: 16,
    });

    const visibleCanvas = createFakeCanvas();
    visibleCanvas.style.width = '300px';
    visibleCanvas.style.height = '400px';

    // Dispara 3 chamadas simultâneas simulando mount + resize + troca de página
    const r1 = doc.renderPdfPage!(1, visibleCanvas, 800, 600);
    const r2 = doc.renderPdfPage!(1, visibleCanvas, 1280, 720);
    const r3 = doc.renderPdfPage!(2, visibleCanvas, 1400, 900);

    await expect(Promise.all([r1, r2, r3])).resolves.toEqual([
      undefined,
      undefined,
      undefined,
    ]);

    // Apenas a renderização mais recente (1400x900) deve ser desenhada no canvas visível
    const expectedFitScale = Math.min(1400 / 600, 900 / 800); // 1.125
    const expectedQuality = 2; // Math.max(dpr=1, 2)
    expect(drawnDimensions).toHaveLength(1);
    expect(visibleCanvas.width).toBe(Math.ceil(600 * expectedFitScale * expectedQuality));
    expect(visibleCanvas.height).toBe(Math.ceil(800 * expectedFitScale * expectedQuality));
    expect(visibleCanvas.style.width).toBe('');
    expect(visibleCanvas.style.height).toBe('');

    // Todos os canvases scratch devem ter sido zerados no finally
    for (const scratch of createdCanvases) {
      expect(scratch.width).toBe(0);
      expect(scratch.height).toBe(0);
    }

    doc.destroy();
  });

  it('clamps oversized viewports and high DPR within 4096 px', async () => {
    vi.stubGlobal('window', { devicePixelRatio: 3 });
    mockPageBaseWidth = 1000;
    mockPageBaseHeight = 1500;

    const { parsePdfBuffer } = await import('@/services/parsers/pdfParser');
    const doc = await parsePdfBuffer(new ArrayBuffer(16), {
      id: 'pdf-clamp',
      name: 'Oversized.pdf',
      sizeBytes: 16,
    });

    const visibleCanvas = createFakeCanvas();
    await doc.renderPdfPage!(1, visibleCanvas, 4000, 4000);

    expect(visibleCanvas.width).toBeLessThanOrEqual(4096);
    expect(visibleCanvas.height).toBeLessThanOrEqual(4096);
    expect(visibleCanvas.width * visibleCanvas.height).toBeLessThanOrEqual(12_582_912);
    expect(visibleCanvas.height).toBeGreaterThan(3000);

    doc.destroy();
  });

  it('deduplicates concurrent renderPdfThumbnail calls and zeroes offscreen canvas', async () => {
    const { parsePdfBuffer } = await import('@/services/parsers/pdfParser');
    const doc = await parsePdfBuffer(new ArrayBuffer(16), {
      id: 'pdf-thumb',
      name: 'Thumbs.pdf',
      sizeBytes: 16,
    });

    const [t1, t2, t3] = await Promise.all([
      doc.renderPdfThumbnail!(3, 220),
      doc.renderPdfThumbnail!(3, 220),
      doc.renderPdfThumbnail!(4, 220),
    ]);

    expect(t1).toBe('data:image/jpeg;base64,abc');
    expect(t2).toBe(t1);
    expect(t3).toBe('data:image/jpeg;base64,abc');
    expect(renderedThumbPages).toEqual([3, 4]);
    expect(createdCanvases.length).toBe(2);
    for (const offscreen of createdCanvases) {
      expect(offscreen.width).toBe(0);
      expect(offscreen.height).toBe(0);
    }

    doc.destroy();
  });
});
