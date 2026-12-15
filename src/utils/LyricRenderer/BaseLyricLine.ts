import type { LyricLine } from '../parseLyric';
import type { FontStyle } from './interface';

export interface IHightlightable {
  highlight(progress: number, index: number): void;
  clearHighlight(): void;
  setStyle(style: FontStyle): void;
}

export interface BaseLyricLine extends IHightlightable {
  maxWidth: number;
  createLyricLine(lyric: LyricLine): void;
}
