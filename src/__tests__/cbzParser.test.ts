import { describe, expect, it } from 'vitest';
import { isSupportedCbzImage, sortCbzEntryNames } from '@/services/parsers/cbzParser';

describe('cbzParser helpers', () => {
  it('accepts supported comic image formats and rejects metadata/macOS junk', () => {
    expect(isSupportedCbzImage('01.jpg')).toBe(true);
    expect(isSupportedCbzImage('cap1/page_02.JPEG')).toBe(true);
    expect(isSupportedCbzImage('pages/03.png')).toBe(true);
    expect(isSupportedCbzImage('pages/04.webp')).toBe(true);

    expect(isSupportedCbzImage('__MACOSX/._01.jpg')).toBe(false);
    expect(isSupportedCbzImage('pages/.DS_Store')).toBe(false);
    expect(isSupportedCbzImage('ComicInfo.xml')).toBe(false);
    expect(isSupportedCbzImage('pages/')).toBe(false);
    expect(isSupportedCbzImage('notes.txt')).toBe(false);
  });

  it('sorts image paths naturally using numeric order', () => {
    const input = [
      'page10.jpg',
      'page2.jpg',
      'page1.jpg',
      'ch10/p1.png',
      'ch2/p1.png',
      'page20.webp',
    ];
    expect(sortCbzEntryNames(input)).toEqual([
      'ch2/p1.png',
      'ch10/p1.png',
      'page1.jpg',
      'page2.jpg',
      'page10.jpg',
      'page20.webp',
    ]);
  });
});
