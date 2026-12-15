import type { LyricLine } from '../../parseLyric';

export interface HighlightState {
  lineIndex: number;
  wordIndex: number;
  progress: number;
}

/**
 * 在按时间升序排列的歌词中二分查找当前应高亮的行下标
 */
export function findCurrentLineIndex(
  lyricData: LyricLine[],
  currentTime: number,
): number {
  let low = 0;
  let high = lyricData.length - 1;
  let result = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lyricData[mid].time <= currentTime) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return result;
}

/**
 * 在逐字歌词行中二分查找当前词下标及进度
 */
export function findWordHighlightState(
  lineData: LyricLine,
  currentTime: number,
): { wordIndex: number; progress: number } {
  const children = lineData.children;
  if (!children?.length) {
    return { wordIndex: -1, progress: 0 };
  }

  let low = 0;
  let high = children.length - 1;
  let wordIndex = -1;

  while (low <= high) {
    const mid = (low + high) >> 1;
    if (children[mid].time <= currentTime) {
      wordIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (wordIndex < 0) {
    return { wordIndex: -1, progress: 0 };
  }

  const word = children[wordIndex];
  const progress =
    word.duration > 0
      ? Math.min((currentTime - word.time) / word.duration, 1)
      : 1;

  return { wordIndex, progress };
}
