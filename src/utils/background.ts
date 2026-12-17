import { getImagePalette, RGBColor } from './utils';

export const DEFAULT_PALETTE: RGBColor[] = [
  [124, 92, 246],
  [236, 96, 168],
  [72, 164, 240],
  [248, 168, 92],
];

export class LyricsBackground {
  private mainColor: RGBColor = [0, 0, 0];
  private lastUrl: string | null = null;
  private token = 0;
  /** 当前封面提取的调色板，供流光背景渲染器使用 */
  palette: RGBColor[] = DEFAULT_PALETTE;
  private listeners = new Set<(palette: RGBColor[]) => void>();

  /** 订阅调色板变化，返回取消订阅函数 */
  subscribe(listener: (palette: RGBColor[]) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    this.listeners.forEach(listener => {
      try {
        listener(this.palette);
      } catch (error) {
        console.error('歌词背景调色板监听回调出错:', error);
      }
    });
  }

  /**
   * 设置歌词页面背景
   * @param {string} url 封面地址
   * @param {boolean} useDynamicBg 是否启用动态背景
   */
  async setAlImage(url?: string, useDynamicBg = false) {
    if (!url) {
      this.lastUrl = null;
      this.mainColor = [245, 245, 245];
      this.palette = DEFAULT_PALETTE;
      this.setStaticBg();
      this.emit();
      return;
    }
    // 去重：同一张图重复调用直接跳过
    if (this.lastUrl === url) return;
    this.lastUrl = url;
    const myToken = ++this.token;
    // 将计算与样式更新放到空闲回调，避免抢占关键渲染
    const schedule = (cb: () => void) => {
      const rif = (window as any).requestIdleCallback as
        | ((cb: () => void) => number)
        | undefined;
      if (rif) rif(cb);
      else setTimeout(cb, 0);
    };
    schedule(async () => {
      const result = await getImagePalette(url);
      // 如果期间又触发了新请求，则放弃旧结果
      if (myToken !== this.token) return;
      if (result) {
        this.mainColor = result.main;
        this.palette = result.palette;
      } else {
        this.mainColor = [245, 245, 245];
        this.palette = DEFAULT_PALETTE;
      }
      // this.setStaticBg();
      this.emit();
    });
  }
  setStaticBg() {
    document.documentElement.style.cssText = `--bg-img:linear-gradient(0deg,rgb(${this.mainColor.join(
      ','
    )}),rgb(245,245,245))`;
  }
}

export const lyricsBackground = new LyricsBackground();
