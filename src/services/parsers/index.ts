import type { DocumentFormat } from '@/types/room';
import { parseCbzBuffer } from './cbzParser';
import { parseEpubBuffer } from './epubParser';
import { parsePdfBuffer } from './pdfParser';
import type { ParsedDocument, SamplePageData } from './types';

export type { EpubChapter, EpubDocumentHandle, ParsedDocument, SampleComicPanel, SamplePageData } from './types';
export { isSupportedCbzImage, sortCbzEntryNames } from './cbzParser';

export function detectDocumentFormat(
  fileName: string,
  mimeType?: string,
): DocumentFormat | null {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = (mimeType ?? '').trim().toLowerCase();

  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') {
    return 'pdf';
  }
  if (
    lowerName.endsWith('.cbz') ||
    lowerMime === 'application/vnd.comicbook+zip' ||
    lowerMime === 'application/x-cbz'
  ) {
    return 'cbz';
  }
  if (
    lowerName.endsWith('.epub') ||
    lowerMime === 'application/epub+zip'
  ) {
    return 'epub';
  }
  return null;
}

export function getMimeTypeForFormat(format: DocumentFormat): string {
  switch (format) {
    case 'pdf':
      return 'application/pdf';
    case 'cbz':
      return 'application/vnd.comicbook+zip';
    case 'epub':
      return 'application/epub+zip';
    case 'sample':
      return 'application/x-sala-sample';
  }
}

export async function parseDocumentBuffer(
  buffer: ArrayBuffer,
  meta: {
    id: string;
    name: string;
    format?: DocumentFormat;
    mimeType?: string;
  },
): Promise<ParsedDocument> {
  const format = meta.format ?? detectDocumentFormat(meta.name, meta.mimeType);

  if (format === 'sample') {
    return createSampleComicDocument(meta.id);
  }
  if (!format) {
    throw new Error(
      'Formato não suportado. Escolha um arquivo .pdf, .cbz ou .epub.',
    );
  }

  const sizeBytes = buffer.byteLength;

  if (format === 'pdf') {
    return parsePdfBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
  }
  if (format === 'cbz') {
    return parseCbzBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
  }
  return parseEpubBuffer(buffer, { id: meta.id, name: meta.name, sizeBytes });
}

const SAMPLE_PAGES: SamplePageData[] = [
  {
    pageNumber: 1,
    chapter: 'CAPÍTULO 01',
    title: 'A Sala no Último Andar',
    subtitle: 'Onde o tempo só avança quando todos concordam',
    panels: [
      {
        caption: 'Chuva fina sobre a avenida paulista. 21h42.',
        tone: 'night',
        aspect: 'wide',
      },
      {
        caption: 'Duas xícaras de café ainda quentes sobre a mesa de carvalho.',
        speaker: 'MARA',
        dialogue: 'Você chegou a ver a última página do número sete?',
        tone: 'amber',
      },
      {
        caption: 'Do outro lado da cidade, a mesma página se acende.',
        speaker: 'TOMÁS',
        dialogue: 'Tô abrindo agora. Não vira sem mim.',
        tone: 'slate',
      },
    ],
  },
  {
    pageNumber: 2,
    chapter: 'CAPÍTULO 01',
    title: 'Silêncio Compartilhado',
    subtitle: 'Dois olhares, uma só edição',
    panels: [
      {
        caption: 'Cada traço de nanquim ganha peso quando alguém também repara nos detalhes.',
        speaker: 'TOMÁS',
        dialogue: 'Dá um zoom no canto esquerdo do quadro de cima...',
        tone: 'dusk',
        aspect: 'wide',
      },
      {
        caption: 'O relógio na parede marca 03:17 — mas na cena anterior era meia-noite.',
        speaker: 'MARA',
        dialogue: 'Eu sabia! O desenhista deixou uma pista ali.',
        tone: 'warm',
      },
      {
        caption: 'Um toque discreto na borda direita. Aguardando 2/2.',
        tone: 'steel',
      },
    ],
  },
  {
    pageNumber: 3,
    chapter: 'CAPÍTULO 01',
    title: 'O Mapa Escondido',
    subtitle: 'Quando o zoom revela o que a pressa ignora',
    panels: [
      {
        caption: 'Entre as prateleiras empoeiradas, um bilhete dobrado em quatro.',
        tone: 'amber',
      },
      {
        caption: 'Caligrafia fina em tinta sépia: "Encontre a página que não foi numerada."',
        speaker: 'MARA',
        dialogue: 'Pronto pra virar?',
        tone: 'night',
      },
      {
        caption: 'Dois votos na mesma direção. Sem spoilers, sem pressa.',
        speaker: 'TOMÁS',
        dialogue: 'Unanimidade. Manda ver.',
        tone: 'slate',
        aspect: 'wide',
      },
    ],
  },
  {
    pageNumber: 4,
    chapter: 'CAPÍTULO 01',
    title: 'Estação Neblina',
    subtitle: 'O trem que não consta no horário oficial',
    panels: [
      {
        caption: 'Plataforma zero. O letreiro pisca apenas em âmbar.',
        tone: 'dusk',
        aspect: 'wide',
      },
      {
        caption: 'O som distante de páginas virando ecoa pelo túnel vazio.',
        speaker: 'CHEFE DA ESTAÇÃO',
        dialogue: 'Vocês dois leram o mesmo capítulo?',
        tone: 'steel',
      },
      {
        caption: 'Eles se entreolham em telas separadas por quilômetros.',
        speaker: 'MARA & TOMÁS',
        dialogue: 'Cada quadro.',
        tone: 'warm',
      },
    ],
  },
  {
    pageNumber: 5,
    chapter: 'CAPÍTULO 01',
    title: 'As Margens',
    subtitle: 'Notas a lápis de leitores antigos',
    panels: [
      {
        caption: 'No Modo Rolagem, é possível voltar a qualquer capítulo em segundos.',
        tone: 'slate',
      },
      {
        caption: 'Mas quando o Modo Página trava de novo, o ritmo volta a ser de todos.',
        speaker: 'TOMÁS',
        dialogue: 'Essa transição ficou boa demais.',
        tone: 'amber',
      },
      {
        caption: 'Um único feixe de luz ilumina a última porta do corredor.',
        tone: 'night',
        aspect: 'wide',
      },
    ],
  },
  {
    pageNumber: 6,
    chapter: 'FIM DO CAPÍTULO 01',
    title: 'Continua...',
    subtitle: 'Pronto para o seu próprio PDF, CBZ ou EPUB',
    panels: [
      {
        caption: 'Use o botão "Abrir Arquivo" no topo para enviar qualquer HQ ou livro direto via WebRTC.',
        tone: 'warm',
        aspect: 'wide',
      },
      {
        caption: 'Zero servidor, zero upload em nuvem. O arquivo vai em blocos de 64 KB direto entre vocês.',
        speaker: 'SALA DE LEITURA',
        dialogue: 'Boa leitura em grupo.',
        tone: 'night',
      },
      {
        caption: 'Fim da amostra interativa — toque na borda esquerda para voltar.',
        tone: 'dusk',
      },
    ],
  },
];

export function createSampleComicDocument(id = 'sample-hq-01'): ParsedDocument {
  return {
    id,
    name: 'Crônicas da Sala Silenciosa — Cap. 1 (Amostra).hq',
    format: 'sample',
    mimeType: 'application/x-sala-sample',
    totalPages: SAMPLE_PAGES.length,
    sizeBytes: 0,
    samplePages: SAMPLE_PAGES,
    destroy() {
      // Sample pages are static in memory
    },
  };
}
