export interface ScrollAnimationConfig {
  duration: number;
  delayPerLine: number;
  easingFunction: (t: number) => number;
}

export const EasingFunctions = {
  easeOutCubic: (t: number): number => 1 - Math.pow(1 - t, 3),
  easeInOut: (t: number): number =>
    t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2,
  easeOutQuart: (t: number): number => 1 - Math.pow(1 - t, 4),
};

interface LineAnimationState {
  fromY: number;
  toY: number;
  fromScale: number;
  toScale: number;
  delay: number;
  done: boolean;
}

export interface ScrollStartOptions {
  fromYs: number[];
  toYs: number[];
  fromScales: number[];
  toScales: number[];
  targetLineIndex: number;
  isRewind: boolean;
  stagger: boolean;
  onFrame?: () => void;
  onComplete?: () => void;
}

export type ScrollUpdateCallback = (
  lineIndex: number,
  y: number,
  scale: number,
) => void;

export class ScrollManager {
  private config: ScrollAnimationConfig;
  private isAnimating: boolean = false;
  private startTime: number = 0;
  private lineStates: LineAnimationState[] = [];
  private onUpdate: ScrollUpdateCallback;
  private onFrame: (() => void) | null = null;
  private onComplete: (() => void) | null = null;

  constructor(
    config: ScrollAnimationConfig,
    onUpdate: ScrollUpdateCallback,
  ) {
    this.config = config;
    this.onUpdate = onUpdate;
  }

  start(options: ScrollStartOptions): void {
    this.stop();
    this.onFrame = null;
    this.onComplete = null;

    const { duration, delayPerLine } = this.config;
    const { fromYs, toYs, fromScales, toScales, targetLineIndex } = options;
    const count = fromYs.length;

    this.lineStates = new Array(count);
    for (let i = 0; i < count; i++) {
      let delay = 0;
      if (options.stagger) {
        if (options.isRewind) {
          if (i < targetLineIndex) {
            delay = (targetLineIndex - i) * delayPerLine;
          }
        } else if (i > targetLineIndex) {
          delay = (i - targetLineIndex) * delayPerLine;
        }
      }

      const fromY = fromYs[i] ?? 0;
      const toY = toYs[i] ?? 0;
      const fromScale = fromScales[i] ?? 1;
      const toScale = toScales[i] ?? 1;

      this.lineStates[i] = {
        fromY,
        toY,
        fromScale,
        toScale,
        delay,
        done: fromY === toY && fromScale === toScale,
      };
    }

    this.startTime = performance.now();
    this.onFrame = options.onFrame ?? null;
    this.onComplete = options.onComplete ?? null;

    if (count === 0) {
      const onComplete = this.onComplete;
      this.onFrame = null;
      this.onComplete = null;
      onComplete?.();
      return;
    }

    this.isAnimating = true;
  }

  stop(): void {
    this.isAnimating = false;
  }

  get running(): boolean {
    return this.isAnimating;
  }

  tick(): void {
    if (!this.isAnimating) {
      return;
    }
    const elapsed = performance.now() - this.startTime;
    const duration = this.config.duration;
    const states = this.lineStates;
    let allDone = true;
    let updated = false;

    for (let i = 0; i < states.length; i++) {
      const state = states[i];
      if (state.done) continue;

      if (elapsed < state.delay) {
        allDone = false;
        continue;
      }

      const progress = Math.min((elapsed - state.delay) / duration, 1);
      if (progress >= 1) {
        state.done = true;
        updated = true;
        this.onUpdate(i, state.toY, state.toScale);
      } else {
        allDone = false;
        updated = true;
        const eased = this.config.easingFunction(progress);
        this.onUpdate(
          i,
          state.fromY + (state.toY - state.fromY) * eased,
          state.fromScale + (state.toScale - state.fromScale) * eased,
        );
      }
    }

    if (updated) {
      this.onFrame?.();
    }

    if (allDone) {
      const onComplete = this.onComplete;
      this.stop();
      this.onFrame = null;
      this.onComplete = null;
      onComplete?.();
    }
  }
}
