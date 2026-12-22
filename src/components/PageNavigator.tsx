import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Lock } from 'lucide-react';
import type { ParsedDocument } from '@/services/parsers';

interface PageNavigatorProps {
  document: ParsedDocument;
  currentPage: number;
  onSelectPage: (pageNumber: number) => void;
  onBackToPageMode: () => void;
}

function PdfThumbnailCard({
  pageNumber,
  isCurrent,
  renderThumbnail,
  onSelect,
}: {
  pageNumber: number;
  isCurrent: boolean;
  renderThumbnail?: (page: number, width?: number) => Promise<string>;
  onSelect: () => void;
}) {
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !renderThumbnail || thumbUrl) return;
    let cancelled = false;
    void renderThumbnail(pageNumber, 220)
      .then((url) => {
        if (!cancelled && url) setThumbUrl(url);
      })
      .catch(() => {
        // fallback remains page number card
      });
    return () => {
      cancelled = true;
    };
  }, [visible, pageNumber, renderThumbnail, thumbUrl]);

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onSelect}
      className={`group relative rounded-xl overflow-hidden bg-[#161920] border transition-all cursor-pointer aspect-[3/4] flex flex-col ${
        isCurrent
          ? 'border-[#e2a856] ring-2 ring-[#e2a856]/30'
          : 'border-white/[0.08] hover:border-white/[0.22]'
      }`}
    >
      <div className="flex-1 w-full bg-[#12151b] flex items-center justify-center overflow-hidden">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={`Miniatura página ${pageNumber}`}
            className="w-full h-full object-cover"
          />
        ) : (
          <span className="font-mono text-lg text-[#5c6373]">{pageNumber}</span>
        )}
      </div>
      <div className="px-2 py-1.5 flex items-center justify-between text-[11px] font-mono bg-[#161920]">
        <span className={isCurrent ? 'text-[#e2a856] font-semibold' : 'text-[#a0a7b5]'}>
          Pág. {pageNumber}
        </span>
        {isCurrent && (
          <span className="text-[9px] uppercase tracking-wider text-[#e2a856]">
            Atual
          </span>
        )}
      </div>
    </button>
  );
}

export function PageNavigator({
  document: parsedDoc,
  currentPage,
  onSelectPage,
  onBackToPageMode,
}: PageNavigatorProps) {
  const [sliderPage, setSliderPage] = useState(currentPage);

  useEffect(() => {
    setSliderPage(currentPage);
  }, [currentPage]);

  const pageNumbers = useMemo(
    () => Array.from({ length: parsedDoc.totalPages }, (_, i) => i + 1),
    [parsedDoc.totalPages],
  );

  const epubChapters = useMemo(
    () => parsedDoc.epubController?.getChapters() ?? [],
    [parsedDoc],
  );

  return (
    <div className="w-screen h-dvh bg-[#0f1115] pt-16 pb-28 overflow-y-auto overflow-x-hidden safe-x">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div className="space-y-1">
            <h2
              className="text-xl sm:text-2xl font-medium text-[#f4f5f8]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Modo Rolagem
            </h2>
            <p className="text-xs sm:text-sm text-[#8f96a6]">
              Escolha qualquer página para sincronizar todos os leitores e travar
              novamente no Modo Página.
            </p>
          </div>
          <button
            type="button"
            onClick={onBackToPageMode}
            className="h-9 px-3.5 rounded-lg bg-[#161920] hover:bg-[#1e222c] border border-white/[0.1] text-xs font-medium text-[#e8eaef] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Lock className="h-3.5 w-3.5 text-[#e2a856]" />
            Voltar ao Modo Página
          </button>
        </div>

        {/* Capítulos do EPUB (quando disponível) */}
        {parsedDoc.format === 'epub' && epubChapters.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="text-xs font-mono uppercase tracking-[0.14em] text-[#8f96a6] flex items-center gap-2">
              <BookOpen className="h-3.5 w-3.5 text-[#e2a856]" />
              Sumário / Capítulos
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {epubChapters.map((chapter, idx) => (
                <button
                  key={`${chapter.href}-${idx}`}
                  type="button"
                  onClick={() => onSelectPage(chapter.pageNumber)}
                  className="text-left px-3.5 py-2.5 rounded-xl bg-[#161920] hover:bg-[#1f242f] border border-white/[0.07] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                >
                  <span className="text-xs sm:text-sm text-[#e8eaef] truncate">
                    {chapter.label}
                  </span>
                  <span className="font-mono text-[11px] text-[#e2a856] shrink-0">
                    p. {chapter.pageNumber}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Grade de miniaturas */}
        <section className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
          {parsedDoc.format === 'cbz' &&
            parsedDoc.imageUrls?.map((url, idx) => {
              const pageNumber = idx + 1;
              const isCurrent = pageNumber === currentPage;
              return (
                <button
                  key={url}
                  type="button"
                  onClick={() => onSelectPage(pageNumber)}
                  className={`rounded-xl overflow-hidden bg-[#161920] border transition-all cursor-pointer aspect-[3/4] flex flex-col ${
                    isCurrent
                      ? 'border-[#e2a856] ring-2 ring-[#e2a856]/30'
                      : 'border-white/[0.08] hover:border-white/[0.22]'
                  }`}
                >
                  <div className="flex-1 w-full overflow-hidden bg-[#12151b]">
                    <img
                      src={url}
                      alt={`Página ${pageNumber}`}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="px-2 py-1.5 flex items-center justify-between text-[11px] font-mono bg-[#161920]">
                    <span className={isCurrent ? 'text-[#e2a856] font-semibold' : 'text-[#a0a7b5]'}>
                      Pág. {pageNumber}
                    </span>
                    {isCurrent && (
                      <span className="text-[9px] uppercase tracking-wider text-[#e2a856]">
                        Atual
                      </span>
                    )}
                  </div>
                </button>
              );
            })}

          {parsedDoc.format === 'pdf' &&
            pageNumbers.map((pageNumber) => (
              <PdfThumbnailCard
                key={pageNumber}
                pageNumber={pageNumber}
                isCurrent={pageNumber === currentPage}
                renderThumbnail={parsedDoc.renderPdfThumbnail}
                onSelect={() => onSelectPage(pageNumber)}
              />
            ))}

          {parsedDoc.format === 'sample' &&
            parsedDoc.samplePages?.map((sample) => {
              const isCurrent = sample.pageNumber === currentPage;
              return (
                <button
                  key={sample.pageNumber}
                  id={`nav-page-${sample.pageNumber}`}
                  type="button"
                  onClick={() => onSelectPage(sample.pageNumber)}
                  className={`rounded-xl overflow-hidden bg-[#161920] border p-3.5 text-left transition-all cursor-pointer aspect-[3/4] flex flex-col justify-between ${
                    isCurrent
                      ? 'border-[#e2a856] ring-2 ring-[#e2a856]/30'
                      : 'border-white/[0.08] hover:border-white/[0.22]'
                  }`}
                >
                  <div className="space-y-1.5">
                    <span className="font-mono text-[10px] tracking-[0.14em] text-[#e2a856]">
                      {sample.chapter}
                    </span>
                    <p
                      className="text-sm font-medium text-[#f4f5f8] leading-snug"
                      style={{ fontFamily: 'var(--font-display)' }}
                    >
                      {sample.title}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <div className="grid grid-cols-2 gap-1">
                      <div className="h-5 rounded-xs bg-white/[0.08] col-span-2" />
                      <div className="h-6 rounded-xs bg-[#e2a856]/18" />
                      <div className="h-6 rounded-xs bg-white/[0.06]" />
                    </div>
                    <div className="pt-1 flex items-center justify-between text-[11px] font-mono">
                      <span className={isCurrent ? 'text-[#e2a856] font-semibold' : 'text-[#a0a7b5]'}>
                        Pág. {sample.pageNumber}
                      </span>
                      {isCurrent && (
                        <span className="text-[9px] uppercase text-[#e2a856]">Atual</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}

          {parsedDoc.format === 'epub' &&
            pageNumbers.map((pageNumber) => {
              const isCurrent = pageNumber === currentPage;
              return (
                <button
                  key={pageNumber}
                  type="button"
                  onClick={() => onSelectPage(pageNumber)}
                  className={`rounded-xl bg-[#161920] border py-5 px-3 transition-all cursor-pointer flex flex-col items-center justify-center gap-1 ${
                    isCurrent
                      ? 'border-[#e2a856] text-[#e2a856] ring-2 ring-[#e2a856]/30'
                      : 'border-white/[0.08] hover:border-white/[0.22] text-[#c7cdd9]'
                  }`}
                >
                  <span className="font-mono text-base font-medium">{pageNumber}</span>
                  <span className="text-[10px] text-[#8f96a6]">
                    {isCurrent ? 'Atual' : 'Posição'}
                  </span>
                </button>
              );
            })}
        </section>
      </div>

      {/* Barra deslizante fixa inferior para saltos rápidos */}
      <div className="fixed bottom-0 inset-x-0 z-30 backdrop-blur-md bg-[#0f1115]/92 border-t border-white/[0.08] px-4 py-3 safe-bottom safe-x">
        <div className="max-w-3xl mx-auto flex items-center gap-3 sm:gap-4">
          <span className="font-mono text-xs text-[#a0a7b5] shrink-0 w-16">
            {sliderPage} / {parsedDoc.totalPages}
          </span>
          <input
            id="page-jump-slider"
            type="range"
            min={1}
            max={Math.max(1, parsedDoc.totalPages)}
            value={sliderPage}
            onChange={(e) => setSliderPage(Number(e.target.value))}
            aria-label="Escolher página"
            className="reading-slider flex-1"
          />
          <button
            id="page-jump-confirm-btn"
            type="button"
            onClick={() => onSelectPage(sliderPage)}
            className="h-9 px-4 rounded-lg bg-[#e2a856] hover:bg-[#eab66b] text-[#0f1115] text-xs font-semibold shrink-0 transition-colors cursor-pointer"
          >
            Ir para p. {sliderPage}
          </button>
        </div>
      </div>
    </div>
  );
}
