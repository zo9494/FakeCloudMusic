import { fcmAudioPlayer } from './audio';
import { DEFAULT_PALETTE } from './background';
import type { RGBColor } from './utils';

const VERTEX_SHADER = `
attribute vec2 aPos;

void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 uRes;
uniform float uTime;
uniform float uDark;
uniform float uPulse;
uniform float uEnergy;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float blob(vec2 p, vec2 c, float r) {
  vec2 d = p - c;
  return exp(-dot(d, d) / (r * r));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = uTime;

  // 缓慢的域扭曲，让色块边缘产生流动、液化的感觉
  vec2 warp = vec2(
    sin(p.y * 3.1 + t * 0.43) + 0.55 * sin(p.y * 5.3 - t * 0.29 + p.x * 1.7),
    cos(p.x * 2.7 - t * 0.37) + 0.55 * cos(p.x * 4.9 + t * 0.23 + p.y * 1.3)
  );
  vec2 q = p + warp * 0.11;

  // 四个缓慢游走、随低频呼吸的色团
  vec2 c0 = vec2(aspect * (0.26 + 0.22 * sin(t * 0.21 + 0.3)), 0.28 + 0.18 * cos(t * 0.17));
  vec2 c1 = vec2(aspect * (0.76 + 0.18 * cos(t * 0.19 + 1.1)), 0.70 + 0.16 * sin(t * 0.15 + 0.5));
  vec2 c2 = vec2(aspect * (0.50 + 0.24 * sin(t * 0.14 + 2.4)), 0.52 + 0.22 * cos(t * 0.18 + 1.7));
  vec2 c3 = vec2(aspect * (0.88 + 0.14 * sin(t * 0.23 + 4.0)), 0.20 + 0.20 * cos(t * 0.13 + 3.1));

  float breathe = 1.0 + 0.16 * uPulse + 0.06 * uEnergy;
  float w0 = blob(q, c0, 0.46 * breathe);
  float w1 = blob(q, c1, 0.42 * breathe);
  float w2 = blob(q, c2, 0.52 * breathe);
  float w3 = blob(q, c3, 0.36 * breathe);

  vec3 base = mix(vec3(0.965, 0.965, 0.975), vec3(0.045, 0.045, 0.065), uDark);
  vec3 col = base;
  col = mix(col, uC0, clamp(w0 * 1.05, 0.0, 1.0) * 0.92);
  col = mix(col, uC1, clamp(w1, 0.0, 1.0) * 0.88);
  col = mix(col, uC2, clamp(w2 * 0.95, 0.0, 1.0) * 0.80);
  col = mix(col, uC3, clamp(w3 * 0.95, 0.0, 1.0) * 0.78);

  // 随低频脉动的流光高光
  float core = blob(q, c2, 0.20 + 0.04 * uPulse);
  col += (uC0 * 0.55 + uC1 * 0.45) * core * (0.16 + 0.42 * uPulse + 0.10 * uEnergy);

  // 暗色主题压低整体亮度，浅色主题更通透
  col = mix(col, col * 0.82, uDark);
  col = mix(mix(col, vec3(1.0), 0.16), col, uDark);

  // 轻微抖动，消除大面积渐变的色带
  col += (hash(gl_FragCoord.xy + fract(t) * 17.0) - 0.5) / 255.0;

  gl_FragColor = vec4(col, 1.0);
}
`;

/** 背景画布参考宽度上限（CSS 像素） */
const MAX_BG_WIDTH = 480;
/** 画布分辨率相对视口的比例，超出的高频细节由 CSS 双线性放大补齐 */
const RES_SCALE = 0.25;
const FPS_PLAYING = 30;
const FPS_IDLE = 20;
const COLOR_COUNT = 4;

interface Options {
  canvas: HTMLCanvasElement;
  container: HTMLElement;
}

interface UniformLocations {
  res: WebGLUniformLocation | null;
  time: WebGLUniformLocation | null;
  dark: WebGLUniformLocation | null;
  pulse: WebGLUniformLocation | null;
  energy: WebGLUniformLocation | null;
  colors: (WebGLUniformLocation | null)[];
}

/**
 * Apple Music 风格流光背景渲染器
 * - 低分辨率 WebGL 全屏三角形，单次 draw call
 * - 仅在激活（歌词页可见）时按帧率上限渲染
 * - 颜色来自封面调色板，亮度/缩放随音频低频能量变化
 */
export class LyricsBgRenderer {
  private canvas: HTMLCanvasElement;
  private container: HTMLElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private uniforms: UniformLocations | null = null;

  private active = false;
  private destroyed = false;
  private playing = false;
  private dark = false;

  private rafId = 0;
  private time = 0;
  private accDt = 0;
  private lastTs = 0;
  private lastDraw = 0;
  private bass = 0;
  private energy = 0;

  private curColors: number[][] = [];
  private targetColors: number[][] = [];

  private resizeObserver: ResizeObserver | null = null;
  private themeQuery: MediaQueryList;
  private onThemeChange = (e: MediaQueryListEvent) => {
    this.dark = e.matches;
    if (this.active) this.draw();
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.stopLoop();
    this.program = null;
    this.buffer = null;
    this.uniforms = null;
  };

  private onContextRestored = () => {
    this.initGL();
    if (this.active) {
      this.resize();
      this.startLoop();
    }
  };

  constructor(options: Options) {
    this.canvas = options.canvas;
    this.container = options.container;
    this.themeQuery = window.matchMedia('(prefers-color-scheme: dark)');
    this.dark = this.themeQuery.matches;
    this.setPalette(DEFAULT_PALETTE);
    this.themeQuery.addEventListener('change', this.onThemeChange);
    this.canvas.addEventListener(
      'webglcontextlost',
      this.onContextLost as EventListener
    );
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.initGL();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  /** 设置目标调色板，渲染时会平滑过渡过去 */
  setPalette(palette: RGBColor[]) {
    if (!palette.length) return;
    const target: number[][] = [];
    for (let i = 0; i < COLOR_COUNT; i++) {
      const c = palette[i % palette.length];
      target.push([c[0] / 255, c[1] / 255, c[2] / 255]);
    }
    this.targetColors = target;
    if (this.curColors.length === 0) {
      this.curColors = target.map(c => c.slice());
    }
  }

  setPlaying(playing: boolean) {
    this.playing = playing;
  }

  setActive(active: boolean) {
    if (this.destroyed || this.active === active) return;
    this.active = active;
    if (active) {
      if (!this.gl) this.initGL();
      // 懒开启频谱分析，只有打开歌词页才接管音频通路
      fcmAudioPlayer.enableAnalyser();
      this.resize();
      this.startLoop();
    } else {
      this.stopLoop();
      this.bass = 0;
      this.energy = 0;
    }
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.active = false;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.themeQuery.removeEventListener('change', this.onThemeChange);
    this.canvas.removeEventListener(
      'webglcontextlost',
      this.onContextLost as EventListener
    );
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    if (this.gl) {
      if (this.program) this.gl.deleteProgram(this.program);
      if (this.buffer) this.gl.deleteBuffer(this.buffer);
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.gl = null;
    this.program = null;
    this.buffer = null;
    this.uniforms = null;
  }

  private initGL() {
    try {
      const gl =
        this.gl ||
        (this.canvas.getContext('webgl', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          powerPreference: 'low-power',
          preserveDrawingBuffer: false,
        }) as WebGLRenderingContext | null);
      if (!gl) return;
      this.gl = gl;

      const vertex = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fragment = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      if (!vertex || !fragment) {
        if (vertex) gl.deleteShader(vertex);
        if (fragment) gl.deleteShader(fragment);
        return;
      }
      const program = gl.createProgram();
      if (!program) return;
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.bindAttribLocation(program, 0, 'aPos');
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.warn('流光背景着色器链接失败:', gl.getProgramInfoLog(program));
        gl.deleteProgram(program);
        return;
      }
      this.program = program;

      const buffer = gl.createBuffer();
      if (!buffer) return;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      this.buffer = buffer;

      this.uniforms = {
        res: gl.getUniformLocation(program, 'uRes'),
        time: gl.getUniformLocation(program, 'uTime'),
        dark: gl.getUniformLocation(program, 'uDark'),
        pulse: gl.getUniformLocation(program, 'uPulse'),
        energy: gl.getUniformLocation(program, 'uEnergy'),
        colors: [
          gl.getUniformLocation(program, 'uC0'),
          gl.getUniformLocation(program, 'uC1'),
          gl.getUniformLocation(program, 'uC2'),
          gl.getUniformLocation(program, 'uC3'),
        ],
      };
    } catch (error) {
      console.warn('流光背景初始化失败，回退到渐变背景:', error);
      this.gl = null;
      this.program = null;
    }
  }

  private compileShader(
    gl: WebGLRenderingContext,
    type: number,
    source: string
  ): WebGLShader | null {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.warn('流光背景着色器编译失败:', gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  private resize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    const scale = Math.min(RES_SCALE, MAX_BG_WIDTH / width);
    const cw = Math.max(64, Math.round(width * scale));
    const ch = Math.max(36, Math.round(height * scale));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.gl?.viewport(0, 0, cw, ch);
    if (this.active) this.draw();
  }

  private startLoop() {
    if (this.rafId || this.destroyed || !this.gl || !this.program) return;
    this.accDt = 0;
    this.lastTs = 0;
    this.lastDraw = 0;
    this.rafId = requestAnimationFrame(this.loop);
  }

  private stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private loop = (ts: number) => {
    if (!this.active || this.destroyed) {
      this.rafId = 0;
      return;
    }
    this.rafId = requestAnimationFrame(this.loop);
    if (document.hidden) {
      this.lastTs = ts;
      return;
    }
    const rawDt = this.lastTs ? (ts - this.lastTs) / 1000 : 0;
    this.lastTs = ts;
    this.accDt += rawDt;
    const interval = 1000 / (this.playing ? FPS_PLAYING : FPS_IDLE);
    if (this.lastDraw && ts - this.lastDraw < interval) return;
    this.lastDraw = ts;
    const step = Math.min(0.1, this.accDt);
    this.accDt = 0;
    this.advance(step);
    this.draw();
  };

  private advance(step: number) {
    // 暂停时降低流动速度，保持画面呼吸感但不抢性能
    this.time += step * (this.playing ? 1 : 0.3);

    const colorK = 1 - Math.exp(-step * 2.4);
    for (let i = 0; i < COLOR_COUNT; i++) {
      for (let j = 0; j < 3; j++) {
        this.curColors[i][j] +=
          (this.targetColors[i][j] - this.curColors[i][j]) * colorK;
      }
    }

    const raw = this.playing ? fcmAudioPlayer.readAudioLevels() : null;
    let targetBass = 0;
    let targetEnergy = 0;
    if (raw) {
      // 设置门限，避免静音段落仍然脉动
      targetBass = Math.min(1, Math.max(0, (raw.bass - 0.18) / 0.5));
      targetEnergy = Math.min(1, Math.max(0, raw.energy));
    } else if (this.playing) {
      // 频谱不可用时的柔和律动兜底
      targetBass = 0.22 + 0.1 * Math.sin(this.time * 1.7);
      targetEnergy = 0.18 + 0.06 * Math.sin(this.time * 1.1 + 1.3);
    }
    // 低频起音快、回落慢
    this.bass +=
      (targetBass - this.bass) *
      (1 - Math.exp(-step * (targetBass > this.bass ? 18 : 4.5)));
    this.energy +=
      (targetEnergy - this.energy) *
      (1 - Math.exp(-step * (targetEnergy > this.energy ? 12 : 3)));
  }

  private draw() {
    const gl = this.gl;
    const uniforms = this.uniforms;
    if (!gl || !this.program || !uniforms) return;
    gl.useProgram(this.program);
    gl.uniform2f(uniforms.res, this.canvas.width, this.canvas.height);
    gl.uniform1f(uniforms.time, this.time);
    gl.uniform1f(uniforms.dark, this.dark ? 1 : 0);
    gl.uniform1f(uniforms.pulse, this.bass);
    gl.uniform1f(uniforms.energy, this.energy);
    for (let i = 0; i < COLOR_COUNT; i++) {
      const c = this.curColors[i];
      gl.uniform3f(uniforms.colors[i], c[0], c[1], c[2]);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
