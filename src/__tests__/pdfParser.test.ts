import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cancelledTasks: number[] = [];
let nextTaskId = 1;
const activeContexts = new Set<CanvasRenderingContext2D>();
const drawnDimensions: Array<{ width: number; height: number; sourceWidth: number; sourceHeight: number }> = [];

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
              width: 600 * scale,
              height: 800 * scale,
            }),
            render: ({ canvasContext }: { canvasContext: CanvasRenderingContext2D }) => {
              const taskId = nextTaskId++;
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

function createFakeCanvas() {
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

  return canvas as unknown as HTMLCanvasElement;
}

describe('pdfParser concurrency safety', () => {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    cancelledTasks.length = 0;
    drawnDimensions.length = 0;
    activeContexts.clear();
    nextTaskId = 1;

    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag === 'canvas') return createFakeCanvas();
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

  it('serializes overlapping renders via offscreen canvas and commits only the latest call', async () => {
    const { parsePdfBuffer } = await import('@/services/parsers/pdfParser');
    const doc = await parsePdfBuffer(new ArrayBuffer(16), {
      id: 'pdf-test',
      name: 'Guerras Secretas #09.pdf',
      sizeBytes: 16,
    });

    const visibleCanvas = createFakeCanvas();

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
    const expectedQuality = 1.5; // Math.max(dpr=1, 1.5)
    expect(drawnDimensions).toHaveLength(1);
    expect(visibleCanvas.width).toBe(Math.ceil(600 * expectedFitScale * expectedQuality));
    expect(visibleCanvas.height).toBe(Math.ceil(800 * expectedFitScale * expectedQuality));
    expect(visibleCanvas.style.width).toBe(`${Math.floor(600 * expectedFitScale)}px`);
    expect(visibleCanvas.style.height).toBe(`${Math.floor(800 * expectedFitScale)}px`);

    doc.destroy();
  });
});
