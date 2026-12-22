import ePub, { type Book, type NavItem, type Rendition } from 'epubjs';
import type { EpubChapter, EpubDocumentHandle, ParsedDocument } from './types';

function flattenTocItems(items: NavItem[] | undefined): NavItem[] {
  if (!items || items.length === 0) return [];
  const result: NavItem[] = [];
  for (const item of items) {
    result.push(item);
    if (item.subitems && item.subitems.length > 0) {
      result.push(...flattenTocItems(item.subitems));
    }
  }
  return result;
}

export async function parseEpubBuffer(
  buffer: ArrayBuffer,
  meta: { id: string; name: string; sizeBytes: number },
): Promise<ParsedDocument> {
  // Copia o buffer para evitar efeitos colaterais no buffer compartilhado do Host
  const book: Book = ePub(buffer.slice(0));
  await book.ready;

  // Gera localizações determinísticas para sincronizar o índice entre dispositivos com telas diferentes
  let totalLocations = 0;
  try {
    const locations = await book.locations.generate(1024);
    totalLocations = Array.isArray(locations) ? locations.length : 0;
  } catch {
    totalLocations = 0;
  }

  const spineItems: Array<{ href?: string; index?: number }> = [];
  const spineAny = book.spine as unknown as {
    items?: Array<{ href?: string; index?: number }>;
  };
  if (Array.isArray(spineAny?.items)) {
    spineItems.push(...spineAny.items);
  }

  const useLocations = totalLocations > 0;
  const totalPages = useLocations
    ? totalLocations
    : Math.max(spineItems.length, 1);

  const tocFlat = flattenTocItems(book.navigation?.toc);
  const chapters: EpubChapter[] = tocFlat
    .map((item, idx) => {
      let pageNumber = idx + 1;
      if (useLocations) {
        const spineMatch = spineItems.find((sp) =>
          sp.href && item.href
            ? item.href.split('#')[0].endsWith(sp.href) ||
              sp.href.endsWith(item.href.split('#')[0])
            : false,
        );
        if (spineMatch && typeof spineMatch.index === 'number') {
          const approx =
            Math.floor(
              (spineMatch.index / Math.max(spineItems.length, 1)) * totalPages,
            ) + 1;
          pageNumber = Math.min(Math.max(approx, 1), totalPages);
        } else {
          pageNumber = Math.min(
            Math.max(
              Math.floor((idx / Math.max(tocFlat.length, 1)) * totalPages) + 1,
              1,
            ),
            totalPages,
          );
        }
      } else {
        const spineIndex = spineItems.findIndex((sp) =>
          sp.href && item.href
            ? item.href.split('#')[0].endsWith(sp.href) ||
              sp.href.endsWith(item.href.split('#')[0])
            : false,
        );
        pageNumber = spineIndex >= 0 ? spineIndex + 1 : Math.min(idx + 1, totalPages);
      }

      return {
        label: item.label?.trim() || `Capítulo ${idx + 1}`,
        href: item.href,
        pageNumber,
      };
    })
    .filter((chapter, index, arr) =>
      index === 0 ? true : chapter.label !== arr[index - 1].label || chapter.pageNumber !== arr[index - 1].pageNumber,
    );

  let rendition: Rendition | null = null;
  let currentContainer: HTMLElement | null = null;
  let destroyed = false;

  const applyDarkTheme = (targetRendition: Rendition) => {
    targetRendition.themes.register('sala-dark', {
      body: {
        background: '#0f1115 !important',
        color: '#e5e7ec !important',
        'font-family': '"Newsreader", Georgia, serif !important',
        'font-size': '18px !important',
        'line-height': '1.68 !important',
        padding: '28px 34px !important',
        margin: '0 !important',
      },
      'p, li, div, span': {
        color: '#e5e7ec !important',
      },
      'h1, h2, h3, h4': {
        color: '#f5f0e6 !important',
        'font-family': '"Newsreader", Georgia, serif !important',
        'line-height': '1.25 !important',
      },
      a: {
        color: '#e2a856 !important',
      },
      img: {
        'max-width': '100% !important',
        height: 'auto !important',
        margin: '0 auto !important',
        display: 'block !important',
      },
    });
    targetRendition.themes.select('sala-dark');
  };

  const resolveTargetForPage = (pageNumber: number): string | number | undefined => {
    const clamped = Math.min(Math.max(Math.round(pageNumber), 1), totalPages);
    if (useLocations) {
      const cfi = book.locations.cfiFromLocation(clamped - 1);
      if (cfi) return cfi;
    }
    const spineItem = spineItems[clamped - 1];
    if (spineItem?.href) return spineItem.href;
    return spineItems[0]?.href ?? 0;
  };

  const epubController: EpubDocumentHandle = {
    async mount(container: HTMLElement) {
      if (destroyed) return;
      if (rendition && currentContainer === container) {
        return;
      }
      if (rendition) {
        try {
          rendition.destroy();
        } catch {
          // ignore
        }
        rendition = null;
      }

      container.innerHTML = '';
      currentContainer = container;

      rendition = book.renderTo(container, {
        width: '100%',
        height: '100%',
        flow: 'paginated',
        spread: 'none',
        allowScriptedContent: false,
      });

      applyDarkTheme(rendition);
      const initialTarget = resolveTargetForPage(1);
      await rendition.display(initialTarget !== undefined ? String(initialTarget) : undefined);
    },

    async goToPage(pageNumber: number) {
      if (destroyed || !rendition) return;
      const target = resolveTargetForPage(pageNumber);
      if (target !== undefined) {
        await rendition.display(String(target));
      }
    },

    getChapters() {
      return chapters;
    },

    resize() {
      if (destroyed || !rendition || !currentContainer) return;
      const width = currentContainer.clientWidth;
      const height = currentContainer.clientHeight;
      if (width > 0 && height > 0) {
        rendition.resize(width, height);
      }
    },

    destroy() {
      if (rendition) {
        try {
          rendition.destroy();
        } catch {
          // ignore
        }
        rendition = null;
      }
      currentContainer = null;
    },
  };

  return {
    id: meta.id,
    name: meta.name,
    format: 'epub',
    mimeType: 'application/epub+zip',
    totalPages,
    sizeBytes: meta.sizeBytes,
    epubController,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      epubController.destroy();
      try {
        book.destroy();
      } catch {
        // ignore
      }
    },
  };
}
