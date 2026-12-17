import { CanvasTextMetrics, TextStyle } from 'pixi.js';

const ENGLISH_WORD_REGEX = /^[a-zA-Z]+(?:[''][a-zA-Z]+)*/;

export class TextUtils {
  private static readonly MAX_WRAP_CACHE = 2000;
  private static readonly MAX_CHAR_WIDTH_CACHE = 4000;
  private static measureStyles = new Map<string, TextStyle>();
  private static wrapCache = new Map<string, string[]>();
  private static charWidthCache = new Map<string, number>();

  private static getMeasureStyle(style: Partial<TextStyle>): TextStyle {
    const fontSize = style.fontSize ?? 26;
    const fontWeight = style.fontWeight ?? 'normal';
    const key = `${fontSize}|${fontWeight}`;

    let textStyle = this.measureStyles.get(key);
    if (!textStyle) {
      textStyle = new TextStyle({ fontSize, fontWeight });
      this.measureStyles.set(key, textStyle);
    }
    return textStyle;
  }

  static getTextWidth(text: string = '', style: Partial<TextStyle>): number {
    if (text.length === 1) {
      const fontSize = style.fontSize ?? 26;
      const fontWeight = style.fontWeight ?? 'normal';
      const key = `${fontSize}|${fontWeight}|${text}`;
      const cached = this.charWidthCache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const width = CanvasTextMetrics.measureText(
        text,
        this.getMeasureStyle(style),
        undefined,
        false,
      ).width;
      if (this.charWidthCache.size >= this.MAX_CHAR_WIDTH_CACHE) {
        const oldestKey = this.charWidthCache.keys().next().value;
        if (oldestKey !== undefined) {
          this.charWidthCache.delete(oldestKey);
        }
      }
      this.charWidthCache.set(key, width);
      return width;
    }
    return CanvasTextMetrics.measureText(
      text,
      this.getMeasureStyle(style),
      undefined,
      false,
    ).width;
  }

  static getTextWrap(
    text: string,
    style: Partial<TextStyle>,
    maxWidth: number,
  ): string[] {
    const fontSize = style.fontSize ?? 26;
    const fontWeight = style.fontWeight ?? 'normal';
    const cacheKey = `${maxWidth}|${fontSize}|${fontWeight}|${text}`;

    const cached = this.wrapCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    const result = this.computeTextWrap(text, style, maxWidth);
    if (this.wrapCache.size >= this.MAX_WRAP_CACHE) {
      this.wrapCache.clear();
    }
    this.wrapCache.set(cacheKey, result);
    return result;
  }

  private static computeTextWrap(
    text: string,
    style: Partial<TextStyle>,
    maxWidth: number,
  ): string[] {
    const result: string[] = [];

    if (this.getTextWidth(text, style) <= maxWidth) {
      return [text.trim()];
    }

    const segments = this.splitTextIntoSegments(text);
    let currentLine = '';
    let currentLineWidth = 0;

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];

      if (currentLine === '' && this.isWhitespace(segment)) {
        continue;
      }

      const segmentWidth = this.getTextWidth(segment, style);
      const testWidth = currentLineWidth + segmentWidth;

      if (testWidth <= maxWidth) {
        currentLine += segment;
        currentLineWidth = testWidth;
      } else {
        if (currentLine) {
          result.push(currentLine.trim());
        }

        if (segmentWidth > maxWidth) {
          const splitSegments = this.breakLongSegment(segment, style, maxWidth);

          for (let j = 0; j < splitSegments.length - 1; j++) {
            result.push(splitSegments[j]);
          }

          currentLine = splitSegments[splitSegments.length - 1];
          currentLineWidth = this.getTextWidth(currentLine, style);
        } else {
          currentLine = this.isWhitespace(segment) ? '' : segment;
          currentLineWidth = currentLine ? segmentWidth : 0;
        }
      }
    }

    if (currentLine) {
      result.push(currentLine.trim());
    }

    return result;
  }

  private static isWhitespace(segment: string): boolean {
    return /^\s+$/.test(segment);
  }

  static isEnglishWord(text: string): boolean {
    return ENGLISH_WORD_REGEX.test(text);
  }

  private static splitTextIntoSegments(text: string): string[] {
    const segments: string[] = [];
    let i = 0;

    while (i < text.length) {
      const char = text[i];

      if (/[a-zA-Z]/.test(char)) {
        const wordMatch = text.slice(i).match(ENGLISH_WORD_REGEX);
        if (wordMatch) {
          segments.push(wordMatch[0]);
          i += wordMatch[0].length;
          continue;
        }
      }

      if (/\s/.test(char)) {
        const spaceMatch = text.slice(i).match(/^\s+/);
        if (spaceMatch) {
          segments.push(spaceMatch[0]);
          i += spaceMatch[0].length;
          continue;
        }
      }

      segments.push(char);
      i++;
    }

    return segments;
  }

  private static breakLongSegment(
    segment: string,
    style: Partial<TextStyle>,
    maxWidth: number,
  ): string[] {
    const result: string[] = [];
    let currentPart = '';
    let currentPartWidth = 0;
    const charWidths = new Array<number>(segment.length);
    for (let i = 0; i < segment.length; i++) {
      charWidths[i] = this.getTextWidth(segment[i], style);
    }

    const isEnglish = this.isEnglishWord(segment);

    if (isEnglish && segment.length > 3) {
      for (let i = 0; i < segment.length; i++) {
        const char = segment[i];
        const charWidth = charWidths[i];
        const testWidth = currentPartWidth + charWidth;

        const nextChar = i < segment.length - 1 ? segment[i + 1] : '';
        const isBeforeApostrophe = nextChar === "'" || nextChar === '’';

        if (testWidth <= maxWidth) {
          currentPart += char;
          currentPartWidth = testWidth;
        } else {
          if (currentPart) {
            if (isBeforeApostrophe && currentPart.length > 1) {
              const lastChar = currentPart[currentPart.length - 1];
              result.push(currentPart.slice(0, -1));
              currentPart = lastChar + char;
              currentPartWidth = charWidths[i - 1] + charWidth;
            } else {
              result.push(currentPart);
              currentPart = char;
              currentPartWidth = charWidth;
            }
          } else {
            currentPart = char;
            currentPartWidth = charWidth;
          }
        }
      }
    } else {
      for (let i = 0; i < segment.length; i++) {
        const char = segment[i];
        const charWidth = charWidths[i];
        const testWidth = currentPartWidth + charWidth;

        if (testWidth <= maxWidth) {
          currentPart += char;
          currentPartWidth = testWidth;
        } else {
          if (currentPart) {
            result.push(currentPart);
          }
          currentPart = char;
          currentPartWidth = charWidth;
        }
      }
    }

    if (currentPart) {
      result.push(currentPart);
    }

    return result;
  }
}
