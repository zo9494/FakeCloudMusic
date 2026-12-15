import { Application, Sprite, Texture, type Renderer } from 'pixi.js';
import type { FontStyle, LyricWordRenderData } from './interface';

export class LyricWordGraphics {
  private app: Application<Renderer>;
  private style: FontStyle;
  renderData?: LyricWordRenderData;
  private progressMask: Sprite | null = null;
  private lastProgress: number = 0;
  private lastHighlightWidth: number = 0;

  constructor(app: Application<Renderer>, style: FontStyle) {
    this.app = app;
    this.style = style;
  }

  createFromText(text: string): void {
    const textTexture = this.app.renderer.canvasText.getTexture({
      text,
      style: {
        fill: 0xffffff,
        fontSize: this.style.fontSize,
        fontWeight: this.style.fontWeight,
      },
    });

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
      return;
    }
    const { normalSprite, highlightSprite } = this.renderData;
    const texture = normalSprite.texture;
    this.detachProgressMask();
    this.renderData = undefined;

    normalSprite.destroy();
    highlightSprite.destroy();

    if (this.progressMask) {
      this.progressMask.destroy();
      this.progressMask = null;
    }

    if (texture) {
      this.app.renderer.canvasText.returnTexture(texture);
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
