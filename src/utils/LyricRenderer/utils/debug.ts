import { PreciseLyricLine } from '../PreciseLyricLine';
import type { NormalLyricLine } from '../NormalLyricLine';

type LyricLineElement = NormalLyricLine | PreciseLyricLine | null;

/** 在控制台输出当前歌词树中各类元素的数量统计 */
export function logElementCount(lines: LyricLineElement[]): void {
  let containerNum = 0;
  let graphicsAndSpriteNum = 0;

  for (const line of lines) {
    if (!line) continue;
    if (line instanceof PreciseLyricLine) {
      containerNum += line.words.length + 1;
      graphicsAndSpriteNum += line.words.length;
    } else {
      containerNum += 1;
      graphicsAndSpriteNum += 1;
    }
  }

  console.log(
    'container: %d; graphics: %d; text: %d; total: %d',
    containerNum,
    graphicsAndSpriteNum,
    graphicsAndSpriteNum,
    containerNum + graphicsAndSpriteNum * 2,
  );
}
