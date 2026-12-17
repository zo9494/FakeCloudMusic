import { Sprite, TextStyle, Texture } from 'pixi.js';
import type { Application, Renderer } from 'pixi.js';
import type { FontStyle, LyricWordRenderData } from './interface';

const MAX_TEXTURE_CACHE_SIZE = 400;

interface TextTextureCacheEntry {
  texture: Texture;
  refs: number;
}

const sharedTextStyles = new Map<string, TextStyle>();
const textureCaches = new WeakMap<
  Application,
  Map<string, TextTextureCacheEntry>
>();

function getSharedTextStyle(
  fontSize: number,
  fontWeight: FontStyle['fontWeight'],
): TextStyle {
  const weight = fontWeight ?? 'normal';
  const key = `${fontSize}|${weight}`;
  let style = sharedTextStyles.get(key);
  if (!style) {
    style = new TextStyle({
      fill: 0xffffff,
      fontSize,
      fontWeight: weight,
    });
    sharedTextStyles.set(key, style);
  }
  return style;
}

function getTextureCache(
  app: Application,
): Map<string, TextTextureCacheEntry> {
  let cache = textureCaches.get(app);
  if (!cache) {
    cache = new Map();
    textureCaches.set(app, cache);
  }
  return cache;
}

function trimTextureCache(
  app: Application,
  cache: Map<string, TextTextureCacheEntry>,
): void {
  if (cache.size <= MAX_TEXTURE_CACHE_SIZE) {
    return;
  }
  const canvasText = app.renderer?.canvasText;
  for (const [key, entry] of cache) {
    if (cache.size <= MAX_TEXTURE_CACHE_SIZE) {
      break;
    }
    if (entry.refs > 0) {
      continue;
    }
    cache.delete(key);
    canvasText?.returnTexture(entry.texture);
  }
}

/** 渲染器销毁前归还所有缓存中的文本纹理 */
export function clearTextTextureCache(app: Application): void {
  const cache = textureCaches.get(app);
  if (!cache) {
    return;
  }
  const canvasText = app.renderer?.canvasText;
  for (const entry of cache.values()) {
    if (entry.refs <= 0) {
      canvasText?.returnTexture(entry.texture);
    }
  }
  cache.clear();
  textureCaches.delete(app);
}

export class LyricWordGraphics {
  private app: Application<Renderer>;
  private style: FontStyle;
  renderData?: LyricWordRenderData;
  private progressMask: Sprite | null = null;
  private lastProgress: number = 0;
  private lastHighlightWidth: number = 0;
  private textureCache: Map<string, TextTextureCacheEntry> | null = null;
  private textureCacheEntry: TextTextureCacheEntry | null = null;

  constructor(app: Application<Renderer>, style: FontStyle) {
    this.app = app;
    this.style = style;
  }

  createFromText(text: string): void {
    this.releaseCachedTexture();

    const cache = getTextureCache(this.app);
    const resolution = this.app.renderer.resolution;
    const key = `${this.style.fontSize}|${this.style.fontWeight ?? 'normal'}|${resolution}|${text}`;
    let entry = cache.get(key);
    if (entry) {
      cache.delete(key);
      cache.set(key, entry);
    } else {
      const textTexture = this.app.renderer.canvasText.getTexture({
        text,
        style: getSharedTextStyle(this.style.fontSize, this.style.fontWeight),
      });
      entry = { texture: textTexture, refs: 0 };
      cache.set(key, entry);
    }
    entry.refs++;
    this.textureCache = cache;
    this.textureCacheEntry = entry;

    const textTexture = entry.texture;
    const normalSprite = new Sprite(textTexture);
    normalSprite.tint = this.style.normal.color;
    normalSprite.alpha = this.style.normal.alpha ?? 1;

    const highlightSprite = new Sprite(textTexture);
    highlightSprite.tint = this.style.highlight.color;
    highlightSprite.alpha = this.style.highlight.alpha ?? 1;
    highlightSprite.visible = false;

    this.renderData = {
      height: normalSprite.height,
      width: normalSprite.width,
      normalSprite,
      highlightSprite,
    };
    this.lastProgress = 0;
    this.lastHighlightWidth = 0;

    trimTextureCache(this.app, cache);
  }

  highlight(progress: number = 1): void {
    if (!this.renderData || progress === this.lastProgress) {
      return;
    }
    this.lastProgress = progress;

    const { width, height, normalSprite, highlightSprite } = this.renderData;
    const highlightWidth = Math.round(width * progress);
    if (highlightWidth === this.lastHighlightWidth) {
      return;
    }
    this.lastHighlightWidth = highlightWidth;

    if (highlightWidth <= 0) {
      normalSprite.visible = true;
      highlightSprite.visible = false;
      this.detachProgressMask();
      return;
    }

    if (highlightWidth >= width) {
      normalSprite.visible = false;
      highlightSprite.visible = true;
      this.detachProgressMask();
      return;
    }

    normalSprite.visible = true;
    highlightSprite.visible = true;
    const mask = this.ensureProgressMask(highlightWidth, height);
    this.attachProgressMask(mask, highlightSprite);
  }

  setStyle(style: FontStyle): void {
    this.style = style;
    if (!this.renderData) {
      return;
    }
    const { normalSprite, highlightSprite } = this.renderData;
    normalSprite.tint = style.normal.color;
    normalSprite.alpha = style.normal.alpha ?? 1;
    highlightSprite.tint = style.highlight.color;
    highlightSprite.alpha = style.highlight.alpha ?? 1;
  }

  clearHighlight(): void {
    this.highlight(0);
  }

  destroy(): void {
    if (!this.renderData) {
      this.releaseCachedTexture();
      return;
    }
    const { normalSprite, highlightSprite } = this.renderData;
    this.detachProgressMask();
    this.renderData = undefined;

    normalSprite.destroy();
    highlightSprite.destroy();

    if (this.progressMask) {
      this.progressMask.destroy();
      this.progressMask = null;
    }

    this.releaseCachedTexture();
  }

  private releaseCachedTexture(): void {
    const entry = this.textureCacheEntry;
    if (!entry) {
      return;
    }
    entry.refs = Math.max(entry.refs - 1, 0);
    const cache = this.textureCache;
    this.textureCacheEntry = null;
    this.textureCache = null;
    if (cache) {
      trimTextureCache(this.app, cache);
    }
  }

  private ensureProgressMask(width: number, height: number): Sprite {
    if (!this.progressMask) {
      this.progressMask = new Sprite(Texture.WHITE);
      this.progressMask.anchor.set(0, 0);
    }
    const mask = this.progressMask;
    mask.x = 0;
    mask.y = 0;
    if (mask.height !== height) {
      mask.height = height;
    }
    if (mask.width !== width) {
      mask.width = width;
    }
    return mask;
  }

  private attachProgressMask(mask: Sprite, target: Sprite): void {
    const parent = target.parent;
    if (parent && mask.parent !== parent) {
      parent.addChild(mask);
    }
    if (target.mask !== mask) {
      target.mask = mask;
    }
  }

  private detachProgressMask(): void {
    const target = this.renderData?.highlightSprite;
    if (target?.mask) {
      target.mask = null;
    }
    const mask = this.progressMask;
    if (mask?.parent) {
      mask.parent.removeChild(mask);
    }
  }

  get width(): number {
    return this.renderData?.width ?? 0;
  }

  get height(): number {
    return this.renderData?.height ?? 0;
  }
}
