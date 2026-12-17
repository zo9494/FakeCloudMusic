import { CanvasTextMetrics, TextStyle } from 'pixi.js';
import type { LyricLine } from '../../parseLyric';
import type { FontStyle } from '../interface';
import { TextUtils } from '../TextUtils';

const textStyleCache = new Map<string, TextStyle>();
const wordSizeCache = new Map<string, { width: number; height: number }>();
const translateHeightCache = new Map<string, number>();
const lineHeightCache = new WeakMap<
  LyricLine,
  { key: string; height: number }
>();

const MAX_WORD_SIZE_CACHE = 4000;
const MAX_TRANSLATE_HEIGHT_CACHE = 1000;

function cacheMapSet<K, V>(map: Map<K, V>, maxSize: number, key: K, value: V) {
  if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function getWordStyle(style: FontStyle): TextStyle {
  const fontSize = style.fontSize;
  const fontWeight = style.fontWeight ?? 'normal';
  const key = `word|${fontSize}|${fontWeight}`;

  let textStyle = textStyleCache.get(key);
  if (!textStyle) {
    textStyle = new TextStyle({ fontSize, fontWeight });
    textStyleCache.set(key, textStyle);
  }
  return textStyle;
}

function getTranslateStyle(fontSize: number, maxWidth: number): TextStyle {
  const key = `translate|${fontSize}|${maxWidth}`;

  let textStyle = textStyleCache.get(key);
  if (!textStyle) {
    textStyle = new TextStyle({
      fontSize,
      wordWrap: true,
      wordWrapWidth: maxWidth,
      breakWords: true,
    });
    textStyleCache.set(key, textStyle);
  }
  return textStyle;
}

/** 与 Pixi CanvasTextGenerator 生成纹理时的取整方式保持一致 */
function toTextureSize(value: number, resolution: number): number {
  return Math.ceil(Math.ceil(Math.max(1, value)) * resolution) / resolution;
}

function getWordSize(
  text: string,
  style: FontStyle,
  resolution: number,
): { width: number; height: number } {
  const fontSize = style.fontSize;
  const fontWeight = style.fontWeight ?? 'normal';
  const key = `${fontSize}|${fontWeight}|${resolution}|${text}`;

  const cached = wordSizeCache.get(key);
  if (cached) {
    return cached;
  }

  const measured = CanvasTextMetrics.measureText(
    text || ' ',
    getWordStyle(style),
    undefined,
    false,
  );
  const size = {
    width: toTextureSize(measured.width, resolution),
    height: toTextureSize(measured.height, resolution),
  };
  cacheMapSet(wordSizeCache, MAX_WORD_SIZE_CACHE, key, size);
  return size;
}

function measureWrappedTextHeight(
  text: string,
  fontSize: number,
  maxWidth: number,
): number {
  const key = `${fontSize}|${maxWidth}|${text}`;
  const cached = translateHeightCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const height = CanvasTextMetrics.measureText(
    text,
    getTranslateStyle(fontSize, maxWidth),
  ).height;
  cacheMapSet(translateHeightCache, MAX_TRANSLATE_HEIGHT_CACHE, key, height);
  return height;
}

function computeLyricLineHeight(
  line: LyricLine,
  style: FontStyle,
  maxWidth: number,
  resolution: number,
): number {
  if (line.children?.length) {
    let x = 0;
    let y = 0;
    let maxHeight = 0;

    for (const word of line.children) {
      const { width, height } = getWordSize(word.text, style, resolution);

      if (x + width >= maxWidth && x > 0) {
        x = 0;
        y += maxHeight;
        maxHeight = 0;
      }
      if (height > maxHeight) {
        maxHeight = height;
      }
      x += width;
    }

    let total = y + maxHeight;
    if (line.translateText) {
      total += measureWrappedTextHeight(
        line.translateText,
        style.fontSize * 0.6,
        maxWidth,
      );
    }
    return total;
  }

  const wordStyle = getWordStyle(style);
  const wrapped = TextUtils.getTextWrap(
    line.text,
    {
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
    },
    maxWidth,
  ).join('\n');
  const mainMeasured = CanvasTextMetrics.measureText(
    wrapped || ' ',
    wordStyle,
    undefined,
    false,
  );
  let total = toTextureSize(mainMeasured.height, resolution);

  if (line.translateText) {
    total += measureWrappedTextHeight(
      line.translateText,
      style.fontSize,
      maxWidth,
    );
  }
  return total;
}

/** 计算单行歌词在给定宽度下的固有高度（不创建任何 Pixi 显示对象） */
export function measureLyricLineHeight(
  line: LyricLine,
  style: FontStyle,
  maxWidth: number,
  resolution: number,
): number {
  const key = `${style.fontSize}|${style.fontWeight ?? 'normal'}|${maxWidth}|${resolution}`;
  const cached = lineHeightCache.get(line);
  if (cached && cached.key === key) {
    return cached.height;
  }

  const height = computeLyricLineHeight(line, style, maxWidth, resolution);
  lineHeightCache.set(line, { key, height });
  return height;
}
