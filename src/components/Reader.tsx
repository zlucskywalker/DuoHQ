import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  TransformComponent,
  TransformWrapper,
  type ReactZoomPanPinchContentRef,
} from 'react-zoom-pan-pinch';
import { ArrowRight, Bookmark, ChevronLeft, ChevronRight, ListOrdered, RotateCcw } from 'lucide-react';
import type { ParsedDocument } from '@/services/parsers';
import type { RoomRole, VoteDirection, VotingSummary } from '@/types/room';
import { classifyTapZone, isShortTap } from '@/utils/gestureMath';
import { formatVoterNames } from '@/utils/votingMachine';

export interface ReaderHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}

interface ReaderProps {
  document: ParsedDocument;
  currentPage: number;
  turnEpoch: number;
  lastTurnDirection: VoteDirection | null;
  votingSummary: VotingSummary;
  role: RoomRole;
  playlistLength?: number;
  activeEditionIndex?: number;
  hasNextEdition?: boolean;
  canCopyProgressLink?: boolean;
  onVote: (direction: VoteDirection) => void;
  onClearVote: () => void;
  onNextEdition?: () => void;
  onToggleEditions?: () => void;
  onCopyProgressLink?: () => void;
  hudVisible?: boolean;
  onToggleHud: () => void;
  onZoomScaleChange?: (scale: number) => void;
}

export const Reader = forwardRef<ReaderHandle, ReaderProps>(function Reader(
  {
    document: parsedDoc,
    currentPage,
    turnEpoch,
    lastTurnDirection,
    votingSummary,
    role,
    playlistLength = 0,
    activeEditionIndex = 0,
    hasNextEdition = false,
    canCopyProgressLink = false,
    onVote,
    onClearVote,
    onNextEdition,
    onToggleEditions,
    onCopyProgressLink,
    hudVisible = true,
    onToggleHud,
    onZoomScaleChange,
  },
  ref,
) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const transformRef = useRef<ReactZoomPanPinchContentRef | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const epubContainerRef = useRef<HTMLDivElement | null>(null);
  const activePointersRef = useRef<Set<number>>(new Set());
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startTime: number;
    wasMultiTouch: boolean;
    movedTooMuch: boolean;
  } | null>(null);
  const lastCenterTapRef = useRef<number>(0);
  const centerTapTimerRef = useRef<number | null>(null);
  const scaleRef = useRef(1);

  const [scale, setScale] = useState(1);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [hasRenderedPdf, setHasRenderedPdf] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderZoom, setRenderZoom] = useState(1);
  const [turnPulse, setTurnPulse] = useState<VoteDirection | null>(null);

  const syncScale = (nextScale: number) => {
    scaleRef.current = nextScale;
    setScale(nextScale);
    onZoomScaleChange?.(nextScale);
  };

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => {
        void transformRef.current?.zoomIn(0.4, 180, 'easeOut');
      },
      zoomOut: () => {
        void transformRef.current?.zoomOut(0.4, 180, 'easeOut');
      },
      resetZoom: () => {
        void transformRef.current?.resetTransform(180, 'easeOut');
      },
    }),
    [],
  );

  // Mede viewport e acompanha rotação (retrato/paisagem) e redimensionamento
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const nextWidth = Math.round(rect.width);
      const nextHeight = Math.round(rect.height);
      if (nextWidth > 0 && nextHeight > 0) {
        setViewport((prev) =>
          prev.width === nextWidth && prev.height === nextHeight
            ? prev
            : { width: nextWidth, height: nextHeight },
        );
        parsedDoc.epubController?.resize();
        if (scaleRef.current <= 1.02) {
          void transformRef.current?.resetTransform(0);
        }
      }
    };

    const handleOrientationChange = () => {
      window.setTimeout(updateSize, 120);
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', handleOrientationChange);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', handleOrientationChange);
    };
  }, [parsedDoc]);

  // Reseta o zoom local suavemente para 1x sempre que a página sincronizada muda
  useEffect(() => {
    if (transformRef.current) {
      void transformRef.current.resetTransform(220, 'easeOut');
    }
    syncScale(1);
  }, [currentPage, parsedDoc.id]);

  // Oculta canvas PDF até a primeira página do novo documento ser renderizada
  useEffect(() => {
    setHasRenderedPdf(false);
  }, [parsedDoc.id]);

  // Pulso visual discreto na borda quando ocorre virada unânime
  useEffect(() => {
    if (!lastTurnDirection || turnEpoch === 0) return;
    setTurnPulse(lastTurnDirection);
    const timer = window.setTimeout(() => setTurnPulse(null), 550);
    return () => window.clearTimeout(timer);
  }, [lastTurnDirection, turnEpoch]);

  // Re-renderiza o PDF em maior resolução quando o zoom local estabiliza (degraus 1x–4x)
  useEffect(() => {
    const target = Math.min(4, Math.max(1, Math.ceil(scale - 0.05)));
    const timer = window.setTimeout(() => setRenderZoom(target), 220);
    return () => window.clearTimeout(timer);
  }, [scale]);

  // Renderiza página PDF
  useEffect(() => {
    if (parsedDoc.format !== 'pdf' || !parsedDoc.renderPdfPage) return;
    if (viewport.width <= 0 || viewport.height <= 0) return;
    const canvas = pdfCanvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    setIsRenderingPage(true);
    setRenderError(null);

    parsedDoc
      .renderPdfPage(
        currentPage,
        canvas,
        Math.max(viewport.width - 24, 280),
        Math.max(viewport.height - 28, 320),
        renderZoom,
      )
      .then(() => {
        if (!cancelled) {
          setHasRenderedPdf(true);
          setIsRenderingPage(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setIsRenderingPage(false);
          setRenderError(
            err instanceof Error
              ? err.message
              : 'Erro ao renderizar a página do PDF.',
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [parsedDoc, currentPage, viewport.width, viewport.height, renderZoom]);

  // Monta e sincroniza página EPUB
  useEffect(() => {
    if (parsedDoc.format !== 'epub' || !parsedDoc.epubController) return;
    const container = epubContainerRef.current;
    if (!container) return;

    let cancelled = false;
    setIsRenderingPage(true);
    setRenderError(null);

    void (async () => {
      try {
        await parsedDoc.epubController?.mount(container);
        await parsedDoc.epubController?.goToPage(currentPage);
        if (!cancelled) setIsRenderingPage(false);
      } catch (err) {
        if (!cancelled) {
          setIsRenderingPage(false);
          setRenderError(
            err instanceof Error ? err.message : 'Erro ao exibir seção EPUB.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [parsedDoc, currentPage]);

  // Atalhos de teclado no Desktop
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        onVote('next');
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        onVote('prev');
      } else if (event.key === 'Escape') {
        event.preventDefault();
        onClearVote();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        void transformRef.current?.zoomIn(0.4, 180, 'easeOut');
      } else if (event.key === '-') {
        event.preventDefault();
        void transformRef.current?.zoomOut(0.4, 180, 'easeOut');
      } else if (event.key === '0') {
        event.preventDefault();
        void transformRef.current?.resetTransform(180, 'easeOut');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onVote, onClearVote]);

  useEffect(() => {
    return () => {
      if (centerTapTimerRef.current !== null) {
        window.clearTimeout(centerTapTimerRef.current);
      }
    };
  }, []);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    activePointersRef.current.add(event.pointerId);
    const multiTouch = activePointersRef.current.size > 1;

    if (multiTouch && gestureRef.current) {
      gestureRef.current.wasMultiTouch = true;
      return;
    }

    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      wasMultiTouch: multiTouch,
      movedTooMuch: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;
    if (activePointersRef.current.size > 1) {
      g.wasMultiTouch = true;
    }
    const dist = Math.hypot(
      event.clientX - g.startX,
      event.clientY - g.startY,
    );
    if (dist >= 10) {
      g.movedTooMuch = true;
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId);
    const g = gestureRef.current;
    if (!g || g.pointerId !== event.pointerId) return;

    const wasMultiTouch = g.wasMultiTouch || activePointersRef.current.size > 0;
    const durationMs = performance.now() - g.startTime;
    const validTap =
      !g.movedTooMuch &&
      isShortTap({
        startX: g.startX,
        startY: g.startY,
        endX: event.clientX,
        endY: event.clientY,
        durationMs,
        wasMultiTouch,
      });

    gestureRef.current = null;

    if (!validTap || !stageRef.current) return;

    const rect = stageRef.current.getBoundingClientRect();
    const zone = classifyTapZone(event.clientX, rect.left, rect.width);

    if (zone === 'left') {
      onVote('prev');
      return;
    }
    if (zone === 'right') {
      onVote('next');
      return;
    }

    // Centro: diferencia toque simples (barra superior) de duplo toque (zoom local 1x <-> 2.2x)
    const now = performance.now();
    if (now - lastCenterTapRef.current < 260) {
      if (centerTapTimerRef.current !== null) {
        window.clearTimeout(centerTapTimerRef.current);
        centerTapTimerRef.current = null;
      }
      lastCenterTapRef.current = 0;

      const transform = transformRef.current;
      if (transform) {
        if (scale > 1.15) {
          void transform.resetTransform(220, 'easeOut');
        } else {
          void transform.zoomToPoint(2.2, event.clientX, event.clientY, 220, 'easeOut');
        }
      }
      return;
    }

    lastCenterTapRef.current = now;
    centerTapTimerRef.current = window.setTimeout(() => {
      centerTapTimerRef.current = null;
      lastCenterTapRef.current = 0;
      onToggleHud();
    }, 240);
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId);
    if (gestureRef.current?.pointerId === event.pointerId) {
      gestureRef.current = null;
    }
  };

  const currentComicImageUrl =
    parsedDoc.format === 'cbz' || parsedDoc.format === 'cbr'
      ? parsedDoc.imageUrls?.[currentPage - 1]
      : undefined;

  const nextVoterLabel = formatVoterNames(votingSummary.nextVoters, 2);
  const prevVoterLabel = formatVoterNames(votingSummary.prevVoters, 2);
  const nextEdgeVoterLabel = formatVoterNames(votingSummary.nextVoters, 1);
  const prevEdgeVoterLabel = formatVoterNames(votingSummary.prevVoters, 1);

  // Texto compacto de status de votação
  let statusBadgeText: string | null = null;
  let statusTone: 'amber' | 'split' | 'sage' = 'amber';

  if (turnPulse) {
    statusBadgeText =
      turnPulse === 'next' ? 'Avançou por unanimidade' : 'Voltou por unanimidade';
    statusTone = 'sage';
  } else if (votingSummary.isSplit) {
    statusBadgeText = `← ${prevEdgeVoterLabel || votingSummary.prevVotes} | ${nextEdgeVoterLabel || votingSummary.nextVotes} →`;
    statusTone = 'split';
  } else if (votingSummary.leadingDirection === 'next') {
    const action = votingSummary.isNextEditionVote ? 'próx. edição' : 'avançar';
    statusBadgeText = nextVoterLabel
      ? `${nextVoterLabel}: ${action} (${votingSummary.nextVotes}/${votingSummary.participantCount})`
      : `${votingSummary.isNextEditionVote ? 'Próx. edição' : 'Avançar'} ${votingSummary.nextVotes}/${votingSummary.participantCount}`;
    statusTone = 'amber';
  } else if (votingSummary.leadingDirection === 'prev') {
    statusBadgeText = prevVoterLabel
      ? `${prevVoterLabel}: voltar (${votingSummary.prevVotes}/${votingSummary.participantCount})`
      : `Voltar ${votingSummary.prevVotes}/${votingSummary.participantCount}`;
    statusTone = 'amber';
  }

  const leftActive = votingSummary.prevVotes > 0 || turnPulse === 'prev';
  const rightActive = votingSummary.nextVotes > 0 || turnPulse === 'next';

  const hasRoomForHud = viewport.height === 0 || viewport.height >= 520;
  const framePaddingClass =
    hudVisible && hasRoomForHud
      ? 'pt-16 pb-14 px-2 sm:px-4'
      : 'p-2 sm:p-4';

  return (
    <div
      ref={stageRef}
      id="reader-stage"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className="relative h-dvh w-screen bg-[#0f1115] overflow-hidden select-none touch-none"
    >
      {/* Palco de zoom e pan 100% local */}
      <TransformWrapper
        ref={transformRef}
        initialScale={1}
        minScale={1}
        maxScale={4}
        centerOnInit
        limitToBounds
        centerZoomedOut
        doubleClick={{ disabled: true }}
        panning={{
          disabled: scale <= 1.02,
          velocityDisabled: false,
        }}
        wheel={{ step: 0.14 }}
        pinch={{ step: 5 }}
        onTransform={(_ref, state) => {
          syncScale(state.scale);
        }}
      >
        <TransformComponent
          wrapperClass="reader-zoom-wrapper"
          contentClass="reader-zoom-content"
        >
          {parsedDoc.format === 'pdf' && (
            <div
              className={`w-full h-full min-w-0 min-h-0 flex items-center justify-center transition-[padding] duration-200 ${framePaddingClass}`}
            >
              <canvas
                ref={pdfCanvasRef}
                className={`block max-w-full max-h-full w-auto h-auto rounded-xs shadow-[0_20px_60px_rgba(0,0,0,0.65)] transition-opacity duration-150 ${
                  hasRenderedPdf ? 'opacity-100' : 'opacity-0'
                }`}
              />
            </div>
          )}

          {(parsedDoc.format === 'cbz' || parsedDoc.format === 'cbr') && currentComicImageUrl && (
            <div
              className={`w-full h-full min-w-0 min-h-0 flex items-center justify-center transition-[padding] duration-200 ${framePaddingClass}`}
            >
              <img
                src={currentComicImageUrl}
                alt={`Página ${currentPage}`}
                draggable={false}
                className="max-w-full max-h-full w-auto h-auto rounded-xs object-contain mx-auto block select-none shadow-[0_20px_60px_rgba(0,0,0,0.65)]"
              />
            </div>
          )}

          {parsedDoc.format === 'epub' && (
            <div
              className={`w-full h-full min-w-0 min-h-0 flex items-center justify-center transition-[padding] duration-200 ${framePaddingClass}`}
            >
              <div
                ref={epubContainerRef}
                className="epub-stage w-[min(94vw,760px)] h-full max-h-[920px] mx-auto bg-[#0f1115] rounded-md overflow-hidden"
              />
            </div>
          )}
        </TransformComponent>
      </TransformWrapper>

      {/* Feedback discreto de carregamento / erro */}
      {isRenderingPage && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center z-20">
          <div className="h-9 w-9 rounded-full border-2 border-white/15 border-t-[#e2a856] animate-spin" />
        </div>
      )}

      {renderError && (
        <div className="fixed inset-x-4 top-20 z-30 max-w-md mx-auto rounded-xl bg-[#2a1517]/95 border border-[#ef4444]/30 px-4 py-3 text-xs text-[#fca5a5] text-center">
          {renderError}
        </div>
      )}

      {/* Borda esquerda (15%) — indicador discreto de voto Voltar */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-y-0 left-0 w-[15%] z-10 transition-opacity duration-200 flex items-center justify-start pl-2 sm:pl-4 ${
          leftActive ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          background:
            turnPulse === 'prev'
              ? 'linear-gradient(90deg, rgba(74, 222, 128, 0.22) 0%, transparent 100%)'
              : 'linear-gradient(90deg, rgba(226, 168, 86, 0.20) 0%, transparent 100%)',
        }}
      >
        <div
          className={`flex flex-col items-center gap-1 px-2 py-2.5 rounded-xl backdrop-blur-sm ${
            turnPulse === 'prev'
              ? 'bg-[#4ade80]/20 text-[#4ade80]'
              : 'bg-[#0f1115]/75 text-[#e2a856]'
          }`}
        >
          <ChevronLeft className="h-5 w-5" />
          <span className="font-mono text-[10px] font-semibold">
            {votingSummary.prevVotes}/{votingSummary.participantCount}
          </span>
          {!turnPulse && prevEdgeVoterLabel && (
            <span
              id="prev-edge-voter-name"
              className="max-w-[74px] sm:max-w-[110px] truncate text-[10px] font-medium leading-tight text-[#f3c677]"
            >
              {prevEdgeVoterLabel}
            </span>
          )}
        </div>
      </div>

      {/* Borda direita (15%) — indicador discreto de voto Avançar */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-y-0 right-0 w-[15%] z-10 transition-opacity duration-200 flex items-center justify-end pr-2 sm:pr-4 ${
          rightActive ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          background:
            turnPulse === 'next'
              ? 'linear-gradient(270deg, rgba(74, 222, 128, 0.22) 0%, transparent 100%)'
              : 'linear-gradient(270deg, rgba(226, 168, 86, 0.20) 0%, transparent 100%)',
        }}
      >
        <div
          className={`flex flex-col items-center gap-1 px-2 py-2.5 rounded-xl backdrop-blur-sm ${
            turnPulse === 'next'
              ? 'bg-[#4ade80]/20 text-[#4ade80]'
              : 'bg-[#0f1115]/75 text-[#e2a856]'
          }`}
        >
          <ChevronRight className="h-5 w-5" />
          <span className="font-mono text-[10px] font-semibold">
            {votingSummary.nextVotes}/{votingSummary.participantCount}
          </span>
          {!turnPulse && nextEdgeVoterLabel && (
            <span
              id="next-edge-voter-name"
              className="max-w-[74px] sm:max-w-[110px] truncate text-[10px] font-medium leading-tight text-[#f3c677]"
            >
              {nextEdgeVoterLabel}
            </span>
          )}
        </div>
      </div>

      {/* Botão discreto para avançar edição quando o Host está na última página */}
      {role === 'host' &&
        hasNextEdition &&
        currentPage >= parsedDoc.totalPages &&
        onNextEdition && (
          <div className="pointer-events-none fixed bottom-16 inset-x-0 z-30 flex items-center justify-center px-4 safe-bottom">
            <button
              id="next-edition-btn"
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onNextEdition();
              }}
              className="pointer-events-auto h-9 px-4 rounded-full backdrop-blur-md bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] text-xs font-semibold flex items-center gap-1.5 shadow-xl transition-colors cursor-pointer"
            >
              Próxima edição
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

      {/* Pílula compacta inferior: edições mobile, contador de página, nome discreto, votação e resetar zoom */}
      <div className="pointer-events-none fixed bottom-4 inset-x-0 z-30 flex items-center justify-center px-4 safe-bottom">
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onPointerUp={(e) => e.stopPropagation()}
          className="pointer-events-auto flex items-center gap-2 rounded-full backdrop-blur-md bg-[#0f1115]/84 border border-white/[0.09] px-3.5 py-1.5 shadow-lg max-w-full"
        >
          {playlistLength > 1 && onToggleEditions && (
            <>
              <button
                id="mobile-editions-pill-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleEditions();
                }}
                aria-label="Abrir lista de edições"
                title="Edições da sala"
                className="sm:hidden inline-flex items-center gap-1 font-mono text-[11px] font-medium text-[#e2a856] hover:text-[#f3c677] transition-colors cursor-pointer shrink-0"
              >
                <ListOrdered className="h-3.5 w-3.5" />
                Ed. {activeEditionIndex + 1}/{playlistLength}
              </button>
              <span className="sm:hidden h-3 w-px bg-white/[0.14] shrink-0" />
            </>
          )}

          <span className="font-mono text-xs text-[#c7cdd9] whitespace-nowrap shrink-0">
            {currentPage} / {parsedDoc.totalPages}
          </span>

          {hudVisible && !statusBadgeText && scale <= 1.08 && playlistLength <= 1 && (
            <>
              <span className="sm:hidden h-3 w-px bg-white/[0.14] shrink-0" />
              <span
                className="sm:hidden max-w-[125px] truncate text-[11px] text-[#8f96a6]"
                title={parsedDoc.name}
              >
                {parsedDoc.name}
              </span>
            </>
          )}

          {statusBadgeText && (
            <>
              <span className="h-3 w-px bg-white/[0.14] shrink-0" />
              <span
                id="voting-status-pill"
                title={statusBadgeText}
                className={`max-w-[205px] sm:max-w-[340px] truncate font-mono text-[11px] font-medium whitespace-nowrap ${
                  statusTone === 'sage'
                    ? 'text-[#4ade80]'
                    : statusTone === 'split'
                      ? 'text-[#fbbf24]'
                      : 'text-[#e2a856]'
                }`}
              >
                {statusBadgeText}
              </span>
            </>
          )}

          {canCopyProgressLink && onCopyProgressLink && (
            <>
              <span className="sm:hidden h-3 w-px bg-white/[0.14] shrink-0" />
              <button
                id="mobile-copy-progress-btn"
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCopyProgressLink();
                }}
                aria-label="Copiar link de onde paramos"
                title="Copiar link de onde paramos"
                className="sm:hidden inline-flex items-center justify-center text-[#e2a856] hover:text-[#f3c677] transition-colors cursor-pointer shrink-0"
              >
                <Bookmark className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {scale > 1.08 && (
            <>
              <span className="h-3 w-px bg-white/[0.14] shrink-0" />
              <button
                type="button"
                onClick={() => void transformRef.current?.resetTransform(200, 'easeOut')}
                className="inline-flex items-center gap-1 font-mono text-[11px] text-[#e8eaef] hover:text-[#e2a856] transition-colors cursor-pointer shrink-0"
                title="Resetar zoom local"
              >
                {scale.toFixed(1)}x
                <RotateCcw className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
});
