import type { LyricLine } from '../../parseLyric';

export interface HighlightState {
  lineIndex: number;
  wordIndex: number;
  progress: number;
}

export interface WordHighlightState {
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
 * 在逐字歌词行中查找当前词下标及进度；支持传入上次词下标作为提示复用结果
 */
export function findWordHighlightState(
  lineData: LyricLine,
  currentTime: number,
  hintIndex: number = -1,
  out?: WordHighlightState,
): WordHighlightState {
  const children = lineData.children;
  const state = out ?? { wordIndex: -1, progress: 0 };
  if (!children?.length) {
    state.wordIndex = -1;
    state.progress = 0;
    return state;
  }

  let wordIndex = -1;
  if (hintIndex >= 0 && hintIndex < children.length) {
    const hint = children[hintIndex];
    if (
      currentTime >= hint.time &&
      (hintIndex + 1 >= children.length ||
        currentTime < children[hintIndex + 1].time)
    ) {
      wordIndex = hintIndex;
    }
  } else if (hintIndex < 0 && currentTime < children[0].time) {
    state.wordIndex = -1;
    state.progress = 0;
    return state;
  }

  if (wordIndex < 0) {
    let low = 0;
    let high = children.length - 1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      if (children[mid].time <= currentTime) {
        wordIndex = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
  }

  if (wordIndex < 0) {
    state.wordIndex = -1;
    state.progress = 0;
    return state;
  }

  const word = children[wordIndex];
  state.wordIndex = wordIndex;
  state.progress =
    word.duration > 0
      ? Math.min((currentTime - word.time) / word.duration, 1)
      : 1;

  return state;
}
