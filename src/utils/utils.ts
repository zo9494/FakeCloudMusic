const timeRegExp = /^\[(?<min>\d+):(?<sec>\d+).(?<millisec>\d+)\]/;
function transformLyricCore(lyric?: string) {
  const lyrics: Pick<Lyric, 'lyric' | 'time'>[] = [];
  if (!lyric) {
    return lyrics;
  }
  const tempLyricArray = lyric.split(/\n/);

  tempLyricArray.forEach(element => {
    const matches = element.match(timeRegExp);
    if (matches) {
      const minute = matches.groups?.min;
      const sec = matches.groups?.sec;
      const millisec = matches.groups?.millisec;
      const time = Number(minute) * 60 + Number(sec) + Number(millisec) / 1000;
      const lyric = element.slice(matches[0].length);
      lyric &&
        lyrics.push({
          time,
          lyric,
        });
    }
  });
  return lyrics;
}
/**
 * 转换歌词
 */
export function transformLyric(lyric: string, tlyric?: string) {
  let lyrics = transformLyricCore(lyric);

  if (tlyric) {
    const temp = new Map<number, Lyric>();
    lyrics.forEach(item => {
      temp.set(item.time, item);
    });
    const tlyrics = transformLyricCore(tlyric);
    tlyrics.forEach(item => {
      if (temp.has(item.time)) {
        temp.set(item.time, {
          ...(temp.get(item.time) as Lyric),
          tlyric: item.lyric,
        });
      }
    });

    lyrics = Array.from(temp.values());
  }

  lyrics.sort((a, b) => a.time - b.time);
  console.table(lyrics);
  return lyrics;
}

export function getArName(Ar?: Base[]) {
  if (!Ar) {
    return '';
  }
  return Ar.map(item => item.origin_name || item.name).join(' / ');
}

export function isNotEmpty(str: string): boolean {
  if (str && /\S/g.test(str)) {
    return false;
  } else {
    return true;
  }
}

export function getImageColor(url: string): Promise<[number, number, number]> {
  return new Promise<[number, number, number]>(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      // 低分辨率采样，降低像素处理量
      const SAMPLE = 32;
      const ratio =
        img.width && img.height
          ? Math.min(SAMPLE / img.width, SAMPLE / img.height)
          : 1;
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      if (!context) {
        resolve([245, 245, 245]);
        return;
      }
      context.drawImage(img, 0, 0, w, h);
      const imageData = context.getImageData(0, 0, w, h).data;

      let rSum = 0,
        gSum = 0,
        bSum = 0,
        count = 0;
      // 正确的 RGBA 跨步遍历
      for (let i = 0; i < imageData.length; i += 4) {
        const a = imageData[i + 3];
        if (a === 0) continue; // 跳过完全透明像素
        rSum += imageData[i];
        gSum += imageData[i + 1];
        bSum += imageData[i + 2];
        count++;
      }

      if (count === 0) {
        resolve([245, 245, 245]);
        return;
      }

      const r = Math.round(rSum / count);
      const g = Math.round(gSum / count);
      const b = Math.round(bSum / count);
      resolve([r, g, b]);
    };
    img.onerror = () => resolve([245, 245, 245]);
    img.src = url;
  });
}

export type RGBColor = [number, number, number];

export interface ImagePalette {
  /** 封面平均色，用于 CSS 渐变兜底 */
  main: RGBColor;
  /** 从封面提取的多色调色板，用于流光背景 */
  palette: RGBColor[];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  switch (max) {
    case r:
      h = (g - b) / d + (g < b ? 6 : 0);
      break;
    case g:
      h = (b - r) / d + 2;
      break;
    default:
      h = (r - g) / d + 4;
  }
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): RGBColor {
  h = ((h % 1) + 1) % 1;
  if (s <= 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [
    Math.round(hue(h + 1 / 3) * 255),
    Math.round(hue(h) * 255),
    Math.round(hue(h - 1 / 3) * 255),
  ];
}

function colorDist2(a: RGBColor, b: RGBColor): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

/** 提升颜色鲜艳度并限制明度区间，避免提取结果发灰或过暗 */
function boostColor(color: RGBColor): RGBColor {
  const [h, s, l] = rgbToHsl(color[0], color[1], color[2]);
  const ns = Math.min(1, s * 1.25 + 0.08);
  const nl = Math.min(0.72, Math.max(0.42, l));
  return hslToRgb(h, ns, nl);
}

function extractPalette(
  pixels: RGBColor[],
  main: RGBColor,
  count: number
): RGBColor[] {
  // 最远点采样初始化聚类中心，保证色相聚散
  const centers: RGBColor[] = [main.slice() as RGBColor];
  while (centers.length < count) {
    let far: RGBColor = pixels[0];
    let farDist = -1;
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      let minDist = Infinity;
      for (let j = 0; j < centers.length; j++) {
        const d = colorDist2(p, centers[j]);
        if (d < minDist) minDist = d;
      }
      if (minDist > farDist) {
        farDist = minDist;
        far = p;
      }
    }
    centers.push(far.slice() as RGBColor);
  }

  // 小样本 k-means 迭代
  let counts: number[] = [];
  for (let iter = 0; iter < 6; iter++) {
    const sums = centers.map(() => [0, 0, 0]);
    counts = centers.map(() => 0);
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      let best = 0;
      let bestDist = Infinity;
      for (let j = 0; j < centers.length; j++) {
        const d = colorDist2(p, centers[j]);
        if (d < bestDist) {
          bestDist = d;
          best = j;
        }
      }
      sums[best][0] += p[0];
      sums[best][1] += p[1];
      sums[best][2] += p[2];
      counts[best]++;
    }
    for (let j = 0; j < centers.length; j++) {
      if (counts[j] > 0) {
        centers[j] = [
          sums[j][0] / counts[j],
          sums[j][1] / counts[j],
          sums[j][2] / counts[j],
        ];
      }
    }
  }

  const ordered = centers
    .map((c, i) => ({
      color: [
        Math.round(c[0]),
        Math.round(c[1]),
        Math.round(c[2]),
      ] as RGBColor,
      weight: counts[i] ?? 0,
    }))
    .sort((a, b) => b.weight - a.weight);

  const palette: RGBColor[] = [];
  for (const item of ordered) {
    let candidate = boostColor(item.color);
    // 颜色过于接近时轻微偏移色相与明度，保证色团层次
    let attempt = 1;
    while (
      attempt <= 3 &&
      palette.some(c => colorDist2(c, candidate) < 2200)
    ) {
      const [h, s, l] = rgbToHsl(
        candidate[0],
        candidate[1],
        candidate[2]
      );
      const nl = Math.min(0.72, Math.max(0.42, l + (attempt % 2 ? 0.06 : -0.06)));
      candidate = hslToRgb(h + 0.08 * attempt, s, nl);
      attempt++;
    }
    palette.push(candidate);
  }
  return palette;
}

/**
 * 从封面图提取主色与多色调色板
 */
export function getImagePalette(url: string): Promise<ImagePalette | null> {
  return new Promise<ImagePalette | null>(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const SAMPLE = 48;
        const ratio =
          img.width && img.height
            ? Math.min(SAMPLE / img.width, SAMPLE / img.height)
            : 1;
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context) {
          resolve(null);
          return;
        }
        context.drawImage(img, 0, 0, w, h);
        const imageData = context.getImageData(0, 0, w, h).data;
        const pixels: RGBColor[] = [];
        let rSum = 0,
          gSum = 0,
          bSum = 0;
        for (let i = 0; i < imageData.length; i += 4) {
          if (imageData[i + 3] < 128) continue;
          const r = imageData[i];
          const g = imageData[i + 1];
          const b = imageData[i + 2];
          pixels.push([r, g, b]);
          rSum += r;
          gSum += g;
          bSum += b;
        }
        if (pixels.length === 0) {
          resolve(null);
          return;
        }
        const main: RGBColor = [
          Math.round(rSum / pixels.length),
          Math.round(gSum / pixels.length),
          Math.round(bSum / pixels.length),
        ];
        resolve({ main, palette: extractPalette(pixels, main, 4) });
      } catch (error) {
        console.warn('提取封面调色板失败:', error);
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function download(song: any) {
  window.electron.ipcRenderer
    .invoke<any>('SAVE_SONG', song, localStorage.cookie)
    .then(res => {
      console.log(res);

      if (res && res.error) {
        alert('下载出错');
      }
    });
}
