import { Application, Container, UPDATE_PRIORITY } from 'pixi.js';
import { debounce } from 'lodash-es';
import { watch } from 'vue';
import type { WatchStopHandle } from 'vue';
import type { LyricLine } from '../parseLyric';
import { NormalLyricLine } from './NormalLyricLine';
import { PreciseLyricLine } from './PreciseLyricLine';
import { ScrollManager, EasingFunctions } from './utils/ScrollManager';
import type { ScrollAnimationConfig } from './utils/ScrollManager';
import { FPSDisplay } from './utils/FPSDisplay';
import {
  lightModeStyle,
  createThemeListener,
  getStyleForTheme,
} from './utils/ThemeManager';
import type { FontStyle } from './interface';
import {
  findCurrentLineIndex,
  findWordHighlightState,
} from './utils/HighlightState';
import type { WordHighlightState } from './utils/HighlightState';
import { logElementCount } from './utils/debug';
import { clearTextTextureCache } from './LyricWordGraphics';
import { measureLyricLineHeight } from './utils/LineMetrics';
import { showLyricFps } from './utils/settings';

interface LyricCanvasOptions {
  canvas: HTMLCanvasElement;
}

const MAX_RENDER_RESOLUTION = 2;

interface LyricLineState {
  y: number;
  scale: number;
  targetScale: number;
  /** 未经缩放的固有高度 */
  height: number;
  /** height * scale + lineGap */
  spacing: number;
  lineEl: NormalLyricLine | PreciseLyricLine | null;
  visible: boolean;
}

export class LyricRenderer {
  canvas: HTMLCanvasElement;
  app: Application;

  private initialized: Promise<void> | null = null;
  currentLineIndex: number = -1;
  lineGap: number = 42;

  private style = lightModeStyle;
  private currentTime: number = 0;
  private previousTime: number = 0;
  private lyricData: LyricLine[] = [];
  private themeUnsubscribe: (() => void) | null = null;
  private viewHeight: number = 0;
  private viewWidth: number = 0;
  private readonly NORMAL_SCALE: number = 0.9;
  private readonly HIGHLIGHT_SCALE: number = 1.0;

  private animationConfig: ScrollAnimationConfig = {
    duration: 800,
    delayPerLine: 90,
    easingFunction: EasingFunctions.easeInOut,
  };

  private scrollManager: ScrollManager;
  private fpsDisplay: FPSDisplay;
  private fpsVisibleWatch: WatchStopHandle | null = null;
  private debouncedResize: ReturnType<typeof debounce>;
  private lineStates: LyricLineState[] = [];
  private lineLayer: Container;
  private renderedStartIndex: number = 0;
  private renderedEndIndex: number = 0;
  private wordHighlightIndex: number = -1;
  private readonly wordHighlightState: WordHighlightState = {
    wordIndex: -1,
    progress: 0,
  };
  private pendingWheelDelta: number = 0;

  // 缩放过渡动画状态（由 onTick 统一驱动）
  private scaleAnimActive: boolean = false;
  private scaleAnimStartTime: number = 0;
  private scaleAnimStartScales: number[] = [];

  // 外部时间源，由 Pixi Ticker 统一驱动播放进度
  private timeSource: (() => number) | null = null;
  private active: boolean = true;

  // 鼠标滚轮相关状态
  private isUserScrolling: boolean = false;
  private hasWheelOffset: boolean = false;
  private userScrollTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly USER_SCROLL_IDLE_DELAY: number = 3000;
  private readonly WHEEL_SCROLL_EDGE_RATIO: number = 0.2;
  private readonly wheelTarget: HTMLElement;

  private destroyed: boolean = false;
  private renderToken: number = 0;

  constructor(options: LyricCanvasOptions) {
    this.canvas = options.canvas;
    this.wheelTarget = this.canvas.parentElement ?? this.canvas;
    this.viewHeight =
      this.canvas.parentElement?.clientHeight || window.innerHeight;
    this.viewWidth =
      this.canvas.parentElement?.clientWidth || window.innerWidth;
    this.app = new Application();
    this.lineLayer = new Container();
    this.lineLayer.sortableChildren = true;

    this.fpsDisplay = new FPSDisplay();
    this.fpsVisibleWatch = watch(
      showLyricFps,
      visible => {
        this.fpsDisplay.setVisible(visible);
        if (visible) {
          this.requestRender();
        }
      },
      { immediate: true }
    );
    this.scrollManager = new ScrollManager(
      this.animationConfig,
      this.onScrollUpdate
    );
    this.debouncedResize = debounce(() => this.onResize(), 400);
    this.wheelTarget.addEventListener('wheel', this.handleWheel, {
      passive: false,
    });
    this.initialized = this.init();
  }

  //  初始化 & 销毁

  /**
   * 异步初始化 Pixi Application、Ticker、主题监听与窗口 resize
   */
  private async init(): Promise<void> {
    await this.app.init({
      canvas: this.canvas,
      resolution: Math.min(window.devicePixelRatio || 1, MAX_RENDER_RESOLUTION),
      autoDensity: true,
      powerPreference: 'low-power',
      backgroundAlpha: 0,
      preference: 'webgl',
      resizeTo: this.canvas.parentElement || window,
    });

    if (this.destroyed) {
      this.app.destroy();
      return;
    }

    this.updateViewDimensions();
    this.app.stage.addChild(this.lineLayer);
    this.app.ticker.add(this.onTick, this);
    this.app.ticker.add(this.checkIdle, this, UPDATE_PRIORITY.UTILITY);

    this.themeUnsubscribe = createThemeListener(isDark => {
      const nextStyle = getStyleForTheme(isDark);
      if (nextStyle === this.style) {
        return;
      }
      this.applyStyle(nextStyle);
    });
    window.addEventListener('resize', this.debouncedResize);

    if (!this.active) {
      this.app.ticker.stop();
    }
  }

  private async whenReady(): Promise<void> {
    await this.initialized;
  }

  /** 每帧推进外部时间源、滚动、缩放过渡动画与 FPS */
  private onTick = (): void => {
    if (this.pendingWheelDelta !== 0) {
      const delta = this.pendingWheelDelta;
      this.pendingWheelDelta = 0;
      this.applyWheelScroll(delta);
    }
    if (this.timeSource) {
      this.setCurrentTime(this.timeSource());
    }
    this.scrollManager.tick();
    this.updateScaleAnimation();
    this.fpsDisplay.update(this.viewWidth);
  };

  /** 渲染完成后的空闲检查：无播放任务和动画时停止 ticker */
  private checkIdle = (): void => {
    if (!this.active) {
      return;
    }
    if (
      this.timeSource === null &&
      !this.scrollManager.running &&
      !this.scaleAnimActive
    ) {
      this.app.ticker.stop();
    }
  };

  private ensureTickerRunning(): void {
    if (this.destroyed || !this.active || !this.app.ticker) {
      return;
    }
    if (!this.app.ticker.started) {
      this.fpsDisplay.resetClock();
      this.app.ticker.start();
    }
  }

  private requestRender(): void {
    this.ensureTickerRunning();
  }

  /** 设置播放时间来源；传 null 停止自动推进，由 Pixi Ticker 统一调度 */
  setTimeSource(source: (() => number) | null): void {
    this.timeSource = source;
    if (source) {
      this.ensureTickerRunning();
    }
  }

  /** 控制渲染器是否激活；不可见时停止 ticker 并结束进行中的动画 */
  setActive(active: boolean): void {
    if (this.destroyed || this.active === active) {
      return;
    }
    this.active = active;
    if (!active) {
      this.finishAnimations();
      if (this.app.ticker) {
        this.app.ticker.stop();
      }
      return;
    }
    this.ensureTickerRunning();
  }

  /** 立即结束滚动与缩放动画，将布局对齐到当前高亮行 */
  private finishAnimations(): void {
    this.pendingWheelDelta = 0;
    this.clearUserScrollTimer();
    this.isUserScrolling = false;
    this.hasWheelOffset = false;
    if (this.scrollManager.running) {
      this.scrollManager.stop();
    }
    this.scaleAnimActive = false;
    const states = this.lineStates;
    if (states.length === 0) {
      return;
    }
    for (let i = 0; i < states.length; i++) {
      const state = states[i];
      state.scale = state.targetScale;
      state.spacing = state.height * state.scale + this.lineGap;
    }
    if (this.currentLineIndex >= 0 && this.currentLineIndex < states.length) {
      this.repositionToLine(this.currentLineIndex);
    } else {
      this.syncLineObjects();
    }
  }

  destroy(): void {
    if (this.destroyed) {
      return;
    }
    this.destroyed = true;
    this.active = false;
    this.timeSource = null;
    this.scrollManager.stop();
    this.scaleAnimActive = false;
    if (this.fpsVisibleWatch) {
      this.fpsVisibleWatch();
      this.fpsVisibleWatch = null;
    }
    if (this.app.ticker) {
      this.app.ticker.remove(this.onTick, this);
      this.app.ticker.remove(this.checkIdle, this);
      this.app.ticker.stop();
    }
    window.removeEventListener('resize', this.debouncedResize);
    this.debouncedResize.cancel();
    this.wheelTarget.removeEventListener('wheel', this.handleWheel);
    this.clearUserScrollTimer();
    this.isUserScrolling = false;

    if (this.themeUnsubscribe) {
      this.themeUnsubscribe();
      this.themeUnsubscribe = null;
    }

    if (this.app.renderer) {
      this.app.stage.removeChildren();
      this.clearLineObjects();
      clearTextTextureCache(this.app);
      this.lineLayer.destroy();
      this.fpsDisplay.destroy();
      this.app.destroy();
    }
  }

  //  视图尺寸 & resize

  private updateViewDimensions(): void {
    this.viewHeight = this.canvas.parentElement?.clientHeight || 0;
    this.viewWidth = this.canvas.parentElement?.clientWidth || 0;
  }

  /** 按当前视图尺寸重建布局；尺寸不变时跳过，避免无意义重建 */
  private async rebuildLayout(): Promise<void> {
    if (this.destroyed || !this.app.renderer || !this.canvas) {
      return;
    }

    this.updateViewDimensions();
    this.app.renderer.resize(this.viewWidth, this.viewHeight);

    if (this.lyricData.length > 0) {
      await this.createLyric(this.lyricData);
    } else {
      this.requestRender();
    }

    this.fpsDisplay.reposition(this.viewWidth);
  }

  /** 窗口尺寸变化时重建布局 */
  async onResize(): Promise<void> {
    if (this.destroyed || !this.app.renderer || !this.canvas) {
      return;
    }

    const prevWidth = this.viewWidth;
    const prevHeight = this.viewHeight;
    this.updateViewDimensions();
    const sizeChanged =
      prevWidth !== this.viewWidth || prevHeight !== this.viewHeight;
    const needsLayout =
      this.lyricData.length > 0 &&
      this.lineStates.length !== this.lyricData.length;

    if (!sizeChanged && !needsLayout) {
      return;
    }

    await this.rebuildLayout();
  }

  /** 主题切换时尽量增量换色；仅字体度量变化或无行时才整体重建 */
  private applyStyle(style: FontStyle): void {
    const prevStyle = this.style;
    this.style = style;

    if (
      prevStyle.fontSize !== style.fontSize ||
      prevStyle.fontWeight !== style.fontWeight ||
      this.lineStates.length === 0
    ) {
      void this.rebuildLayout();
      return;
    }

    for (const state of this.lineStates) {
      state.lineEl?.setStyle(style);
    }
    this.requestRender();
  }

  //  歌词数据注入

  /** 设置歌词数据，若传入的数组引用与上次相同则跳过重建 */
  setLyric(lyric: LyricLine[]): void {
    if (this.destroyed || this.lyricData === lyric) {
      return;
    }
    // 停止所有进行中的动画
    this.scrollManager.stop();
    this.scaleAnimActive = false;
    this.pendingWheelDelta = 0;
    // 重置状态，确保新歌词从头开始高亮
    this.currentLineIndex = -1;
    this.currentTime = 0;
    this.previousTime = 0;
    this.wordHighlightIndex = -1;
    this.wordHighlightState.wordIndex = -1;
    this.wordHighlightState.progress = 0;
    this.lyricData = lyric;
    this.createLyric(lyric);
  }

  /**
   * 计算所有歌词行的轻量布局数据，仅为视口附近的行创建 Pixi 对象
   */
  private async createLyric(lyric: LyricLine[]): Promise<void> {
    this.clearUserScrollTimer();
    this.isUserScrolling = false;
    this.hasWheelOffset = false;
    this.pendingWheelDelta = 0;
    this.scrollManager.stop();
    this.scaleAnimActive = false;
    const token = ++this.renderToken;

    await this.whenReady();
    if (this.destroyed || token !== this.renderToken) {
      return;
    }
    this.updateViewDimensions();
    this.wordHighlightIndex = -1;
    this.wordHighlightState.wordIndex = -1;
    this.wordHighlightState.progress = 0;

    const availableWidth = Math.max(this.viewWidth - 20, 100);
    const resolution = this.app.renderer.resolution;
    const hasCurrentLine =
      this.currentLineIndex >= 0 && this.currentLineIndex < lyric.length;

    this.clearLineObjects();

    const states: LyricLineState[] = new Array(lyric.length);
    for (let index = 0; index < lyric.length; index++) {
      const line = lyric[index];
      const height = measureLyricLineHeight(
        line,
        this.style,
        availableWidth,
        resolution
      );
      const scale =
        hasCurrentLine && index === this.currentLineIndex
          ? this.HIGHLIGHT_SCALE
          : this.NORMAL_SCALE;
      states[index] = {
        y: 0,
        scale,
        targetScale: scale,
        height,
        spacing: height * scale + this.lineGap,
        lineEl: null,
        visible: false,
      };
    }

    let y = 0;
    for (let index = 0; index < states.length; index++) {
      const state = states[index];
      if (index === 0) {
        y = this.viewHeight / 2 - (state.height * state.scale) / 2;
      } else {
        y += states[index - 1].spacing;
      }
      state.y = y;
    }

    this.lineStates = states;

    if (hasCurrentLine) {
      this.repositionToLine(this.currentLineIndex);
    } else {
      this.syncLineObjects();
    }

    logElementCount(this.lineStates.map(state => state.lineEl));

    this.fpsDisplay.create();
    this.fpsDisplay.addToStage(this.app.stage);
    this.requestRender();
  }

  private clearLineObjects(): void {
    for (const state of this.lineStates) {
      if (state.lineEl) {
        state.lineEl.destroy({ children: true });
        state.lineEl = null;
        state.visible = false;
      }
    }
    this.lineStates = [];
    this.renderedStartIndex = 0;
    this.renderedEndIndex = 0;
  }

  /** 工厂：根据歌词行是否有 children 决定创建普通行还是逐字行 */
  private createLyricLine(
    line: LyricLine,
    width: number
  ): NormalLyricLine | PreciseLyricLine {
    if (line.children?.length) {
      return new PreciseLyricLine({
        app: this.app,
        line,
        maxWidth: width,
        style: this.style,
      });
    }
    return new NormalLyricLine({
      app: this.app,
      line,
      maxWidth: width,
      style: this.style,
    });
  }

  /**
   * 根据逻辑布局同步视口附近窗口内的 Pixi 歌词行：
   * 进入窗口时创建，离开窗口时销毁，并更新位置、缩放、遮罩与高亮。
   */
  private syncLineObjects(): void {
    if (this.destroyed || !this.app.renderer) {
      return;
    }
    const states = this.lineStates;
    if (states.length === 0) {
      return;
    }

    const availableWidth = Math.max(this.viewWidth - 20, 100);
    const buffer = Math.max(this.viewHeight * 0.5, 200);
    const windowTop = -buffer;
    const windowBottom = this.viewHeight + buffer;

    // 行底部随索引单调递增，二分定位窗口内首个/末个需要处理的行
    let low = 0;
    let high = states.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      const state = states[mid];
      if (state.y + state.height * state.scale <= windowTop) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    const startIndex = low;

    let endIndex = startIndex;
    while (endIndex < states.length && states[endIndex].y < windowBottom) {
      endIndex++;
    }

    const prevStart = this.renderedStartIndex;
    const prevEnd = this.renderedEndIndex;
    for (let index = prevStart; index < prevEnd; index++) {
      if (index >= startIndex && index < endIndex) {
        continue;
      }
      const state = states[index];
      if (state?.lineEl) {
        state.lineEl.destroy({ children: true });
        state.lineEl = null;
        state.visible = false;
      }
    }
    this.renderedStartIndex = startIndex;
    this.renderedEndIndex = endIndex;

    for (let index = startIndex; index < endIndex; index++) {
      const state = states[index];
      const lineTop = state.y;
      const lineBottom = lineTop + state.height * state.scale;

      let lineEl = state.lineEl;
      if (!lineEl) {
        lineEl = this.createLyricLine(this.lyricData[index], availableWidth);
        state.lineEl = lineEl;
        state.visible = false;
        lineEl.visible = false;
        lineEl.x = 10;
        lineEl.zIndex = index;
        this.lineLayer.addChild(lineEl);

        if (index === this.currentLineIndex) {
          this.applyHighlightToLine(lineEl, index);
        }
      }

      if (lineEl.y !== lineTop) {
        lineEl.y = lineTop;
      }
      if (lineEl.scale.x !== state.scale) {
        lineEl.scale.set(state.scale);
      }

      const isVisible = lineBottom > 0 && lineTop < this.viewHeight;
      if (state.visible !== isVisible) {
        state.visible = isVisible;
        lineEl.visible = isVisible;
      }
    }
  }

  //  时间推进 & 高亮

  /** 外部每帧调用的时间更新入口 */
  setCurrentTime(millisecond: number = 0): void {
    if (this.destroyed || millisecond === this.currentTime) {
      return;
    }
    this.currentTime = millisecond;
    this.updateHighlight();
  }

  private updateHighlight(): void {
    if (this.lyricData.length === 0) {
      return;
    }

    const newLineIndex = this.resolveCurrentLineIndex();
    if (newLineIndex !== this.currentLineIndex) {
      this.switchToLine(newLineIndex);
    }

    // 普通行在切行或按需创建时已一次性高亮，只有逐字行需要每帧推进进度
    this.updateCurrentWordHighlight();
  }

  /** 顺序播放时直接复用当前行索引，仅切行、倒退或 seek 时二分查找 */
  private resolveCurrentLineIndex(): number {
    const data = this.lyricData;
    const current = this.currentLineIndex;
    const length = data.length;
    if (length === 0) {
      return -1;
    }
    if (current >= 0 && current < length) {
      if (
        this.currentTime >= data[current].time &&
        (current + 1 >= length || this.currentTime < data[current + 1].time)
      ) {
        return current;
      }
    } else if (current < 0 && this.currentTime < data[0].time) {
      return -1;
    }
    return findCurrentLineIndex(data, this.currentTime);
  }

  /** 切换高亮行：更新缩放目标、清除旧行、高亮新行、触发滚动 */
  private switchToLine(newLineIndex: number): void {
    const states = this.lineStates;
    if (
      this.currentLineIndex >= 0 &&
      this.currentLineIndex < states.length
    ) {
      states[this.currentLineIndex].targetScale = this.NORMAL_SCALE;
    }
    if (newLineIndex >= 0 && newLineIndex < states.length) {
      states[newLineIndex].targetScale = this.HIGHLIGHT_SCALE;
    }

    if (
      this.currentLineIndex >= 0 &&
      this.currentLineIndex < states.length
    ) {
      states[this.currentLineIndex].lineEl?.clearHighlight();
    }

    if (newLineIndex >= 0 && newLineIndex < states.length) {
      const newLineEl = states[newLineIndex].lineEl;
      if (newLineEl instanceof NormalLyricLine) {
        newLineEl.highlight(1);
      }
      this.scrollTo(newLineIndex);
    }

    this.currentLineIndex = newLineIndex;
    this.wordHighlightIndex = -1;
    this.wordHighlightState.wordIndex = -1;
    this.wordHighlightState.progress = 0;
    this.runScaleAnimation();
  }

  /** 为当前行或新建的当前行应用词级高亮 */
  private highlightPreciseLine(
    lineEl: PreciseLyricLine,
    lineData: LyricLine
  ): void {
    if (!lineData?.children?.length) {
      return;
    }
    const state = findWordHighlightState(
      lineData,
      this.currentTime,
      this.wordHighlightIndex,
      this.wordHighlightState
    );
    this.wordHighlightIndex = state.wordIndex;
    if (state.wordIndex >= 0) {
      lineEl.highlight(state.progress, state.wordIndex);
    } else {
      lineEl.clearHighlight();
    }
  }

  private applyHighlightToLine(
    lineEl: NormalLyricLine | PreciseLyricLine,
    index: number
  ): void {
    if (lineEl instanceof NormalLyricLine) {
      lineEl.highlight(1);
    } else {
      this.highlightPreciseLine(lineEl, this.lyricData[index]);
    }
  }

  /** 推进当前逐字行的词级高亮 */
  private updateCurrentWordHighlight(): void {
    const index = this.currentLineIndex;
    if (index < 0 || index >= this.lineStates.length) {
      return;
    }

    const lineEl = this.lineStates[index].lineEl;
    if (!(lineEl instanceof PreciseLyricLine)) {
      return;
    }

    const lineData = this.lyricData[index];
    if (!lineData?.children?.length) {
      return;
    }

    this.highlightPreciseLine(lineEl, lineData);
  }

  //  缩放动画

  /** 不影响滚动时的独立缩放过渡动画，由 onTick 驱动 */
  private runScaleAnimation(): void {
    if (this.scrollManager.running) {
      return;
    }
    this.scaleAnimActive = true;
    this.scaleAnimStartTime = performance.now();
    this.scaleAnimStartScales = this.lineStates.map(state => state.scale);
    this.ensureTickerRunning();
  }

  private updateScaleAnimation(): void {
    if (!this.scaleAnimActive || this.scrollManager.running) {
      return;
    }

    const elapsed = performance.now() - this.scaleAnimStartTime;
    const progress = Math.min(elapsed / this.animationConfig.duration, 1);
    const isDone = progress >= 1;
    const eased = isDone
      ? 1
      : this.animationConfig.easingFunction(progress);
    const startScales = this.scaleAnimStartScales;
    const states = this.lineStates;

    for (let i = 0; i < states.length; i++) {
      const state = states[i];
      const scale = isDone
        ? state.targetScale
        : startScales[i] + (state.targetScale - startScales[i]) * eased;
      state.scale = scale;
      state.spacing = state.height * scale + this.lineGap;
    }

    if (isDone) {
      this.scaleAnimActive = false;
    }

    this.syncLineObjects();
  }

  //  滚动

  /** 启动平滑滚动动画到目标行 */
  private scrollTo(targetLineIndex: number, force: boolean = false): void {
    if (this.isUserScrolling) {
      return;
    }

    const isRewind = this.currentTime < this.previousTime;
    if (this.scrollManager.running) {
      this.scrollManager.stop();
    }
    this.previousTime = this.currentTime;

    if (
      targetLineIndex < 0 ||
      targetLineIndex >= this.lineStates.length ||
      (targetLineIndex === this.currentLineIndex && !force)
    ) {
      return;
    }

    this.scaleAnimActive = false;

    this.scrollManager.start({
      fromYs: this.lineStates.map(state => state.y),
      toYs: this.calculateTargetPositions(targetLineIndex),
      fromScales: this.lineStates.map(state => state.scale),
      toScales: this.lineStates.map(state => state.targetScale),
      targetLineIndex,
      isRewind,
      stagger: !this.hasWheelOffset,
      onFrame: () => this.syncLineObjects(),
      onComplete: () => {
        this.hasWheelOffset = false;
        this.syncLineObjects();
      },
    });
    this.ensureTickerRunning();
  }

  /** ScrollManager 每帧回调：仅更新轻量逻辑状态，帧末统一同步显示对象 */
  private onScrollUpdate = (
    lineIndex: number,
    y: number,
    scale: number
  ): void => {
    const state = this.lineStates[lineIndex];
    if (!state) return;

    state.y = y;
    state.scale = scale;
    state.spacing = state.height * scale + this.lineGap;
  };

  //  鼠标滚轮交互

  /** 滚轮事件：进入用户浏览模式，暂停自动跟随并手动移动所有歌词行 */
  private handleWheel = (event: WheelEvent): void => {
    if (this.lineStates.length === 0) {
      return;
    }

    let deltaY = event.deltaY;
    if (event.deltaMode === 1) {
      deltaY *= 24;
    } else if (event.deltaMode === 2) {
      deltaY *= this.viewHeight;
    }
    if (deltaY === 0) {
      return;
    }

    if (event.cancelable) {
      event.preventDefault();
    }

    if (!this.isUserScrolling) {
      this.isUserScrolling = true;
      this.scrollManager.stop();
      this.scaleAnimActive = false;
    }

    this.pendingWheelDelta += deltaY;
    this.scheduleAutoScrollResume();
    this.requestRender();
  };

  /** 按滚轮增量移动所有行并限制在可视边界内 */
  private applyWheelScroll(deltaY: number): void {
    const states = this.lineStates;
    const firstState = states[0];
    const lastIndex = states.length - 1;
    const lastState = states[lastIndex];

    const contentTop = firstState.y;
    const contentBottom =
      lastState.y + lastState.height * lastState.scale;

    // 向下滚动（deltaY > 0）时内容上移
    let shift = -deltaY;
    const minShift =
      this.viewHeight * this.WHEEL_SCROLL_EDGE_RATIO - contentBottom;
    const maxShift =
      this.viewHeight * (1 - this.WHEEL_SCROLL_EDGE_RATIO) - contentTop;
    shift = Math.min(Math.max(shift, minShift), maxShift);

    if (shift === 0) {
      return;
    }

    for (const state of states) {
      state.y += shift;
    }
    this.hasWheelOffset = true;
    this.syncLineObjects();
  }

  /** 重置空闲计时器，用户停止滚动一段时间后平滑回正到当前高亮行 */
  private scheduleAutoScrollResume(): void {
    this.clearUserScrollTimer();
    this.userScrollTimer = setTimeout(() => {
      this.userScrollTimer = null;
      if (!this.isUserScrolling) {
        return;
      }
      this.isUserScrolling = false;
      if (
        this.currentLineIndex >= 0 &&
        this.currentLineIndex < this.lineStates.length
      ) {
        this.scrollTo(this.currentLineIndex, true);
      } else {
        this.requestRender();
      }
    }, this.USER_SCROLL_IDLE_DELAY);
  }

  private clearUserScrollTimer(): void {
    if (this.userScrollTimer !== null) {
      clearTimeout(this.userScrollTimer);
      this.userScrollTimer = null;
    }
  }

  //  布局计算

  /**
   * 单次遍历计算全部行的目标 Y 坐标（O(n)）
   * @param highlightLineIndex 高亮行下标，小于 0 表示初始布局
   */
  private calculateTargetPositions(highlightLineIndex: number): number[] {
    const states = this.lineStates;
    const count = states.length;
    const positions = new Array<number>(count);
    if (count === 0) {
      return positions;
    }

    if (highlightLineIndex < 0) {
      const firstState = states[0];
      positions[0] =
        this.viewHeight / 2 - (firstState.height * firstState.scale) / 2;
      for (let i = 1; i < count; i++) {
        positions[i] = positions[i - 1] + states[i - 1].spacing;
      }
      return positions;
    }

    const highlightState = states[highlightLineIndex];
    const highlightLineHeight =
      highlightState.height * highlightState.scale;
    const highlightY = (this.viewHeight - highlightLineHeight) / 2;
    positions[highlightLineIndex] = highlightY;

    for (let i = highlightLineIndex - 1; i >= 0; i--) {
      positions[i] = positions[i + 1] - states[i].spacing;
    }
    for (let i = highlightLineIndex + 1; i < count; i++) {
      positions[i] = positions[i - 1] + states[i - 1].spacing;
    }

    return positions;
  }

  /** 布局重建后将所有行直接定位到目标行居中位置（无动画） */
  private repositionToLine(targetIndex: number): void {
    const positions = this.calculateTargetPositions(targetIndex);
    const states = this.lineStates;
    for (let i = 0; i < positions.length; i++) {
      states[i].y = positions[i];
    }
    this.syncLineObjects();
  }
}
