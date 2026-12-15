import { CanvasTextMetrics, TextStyle } from 'pixi.js';
import type { LyricLine } from '../../parseLyric';
import type { FontStyle } from '../interface';
import { TextUtils } from '../TextUtils';

const textStyleCache = new Map<string, TextStyle>();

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

function measureWrappedTextHeight(
  text: string,
  fontSize: number,
  maxWidth: number,
): number {
  return CanvasTextMetrics.measureText(
    text,
    getTranslateStyle(fontSize, maxWidth),
  ).height;
}

/** 计算单行歌词在给定宽度下的固有高度（不创建任何 Pixi 显示对象） */
export function measureLyricLineHeight(
  line: LyricLine,
  style: FontStyle,
  maxWidth: number,
  resolution: number,
): number {
  const wordStyle = getWordStyle(style);

  if (line.children?.length) {
    let x = 0;
    let y = 0;
    let maxHeight = 0;

    for (const word of line.children) {
      const measured = CanvasTextMetrics.measureText(
        word.text || ' ',
        wordStyle,
        undefined,
        false,
      );
      const width = toTextureSize(measured.width, resolution);
      const height = toTextureSize(measured.height, resolution);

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
