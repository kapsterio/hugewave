import * as THREE from 'three';
import { SeededRandom, tileableFbm, clamp } from './noise';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap?: THREE.CanvasTexture;
}

export interface TextureLibrary {
  rangerHull: PBRTextureSet;
  rangerMarking: THREE.CanvasTexture;
  heatTiles: PBRTextureSet;
  suitFabric: PBRTextureSet;
  suitCarbon: PBRTextureSet;
  gloveGrip: PBRTextureSet;
  chronoDisplay: THREE.CanvasTexture;
  seabed: PBRTextureSet;
  kaptonFoil: PBRTextureSet;
  waterFoam: THREE.CanvasTexture;
  waterNoise: THREE.CanvasTexture;
  mistSprite: THREE.CanvasTexture;
  sparkSprite: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTex(
  canvas: HTMLCanvasElement,
  opts: { srgb?: boolean; repeat?: [number, number]; wrap?: THREE.Wrapping; maxAniso?: number } = {}
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = opts.wrap ?? THREE.RepeatWrapping;
  tex.wrapT = opts.wrap ?? THREE.RepeatWrapping;
  if (opts.repeat) tex.repeat.set(opts.repeat[0], opts.repeat[1]);
  tex.anisotropy = opts.maxAniso ?? 8;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalCanvas(heights: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const idx = (x: number, y: number) => ((y + size) % size) * size + ((x + size) % size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = heights[idx(x - 1, y)];
      const r = heights[idx(x + 1, y)];
      const u = heights[idx(x, y - 1)];
      const d = heights[idx(x, y + 1)];
      let nx = (l - r) * strength;
      let ny = (u - d) * strength;
      let nz = 1.0;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const o = (y * size + x) * 4;
      data[o] = Math.round((nx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function createRangerHullTextures(maxAniso: number): PBRTextureSet {
  const size = 2048;
  const rng = new SeededRandom(101);
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const [metC, met] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  col.fillStyle = '#c5cbd0';
  col.fillRect(0, 0, size, size);
  rough.fillStyle = '#787878';
  rough.fillRect(0, 0, size, size);
  met.fillStyle = '#424242';
  met.fillRect(0, 0, size, size);

  const gridX = 8;
  const gridY = 12;
  const cellW = size / gridX;
  const cellH = size / gridY;

  for (let gy = 0; gy < gridY; gy++) {
    for (let gx = 0; gx < gridX; gx++) {
      const shade = rng.range(188, 206); // subtle cohesive aerospace ceramic tone (no checkerboard!)
      const warm = rng.range(-3, 3);
      const x = gx * cellW;
      const y = gy * cellH;
      col.fillStyle = `rgb(${Math.round(shade + warm)}, ${Math.round(shade + 1)}, ${Math.round(shade + 3)})`;
      col.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);

      const rVal = Math.round(rng.range(118, 178)); // prevent mirror blowout flares!
      rough.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rough.fillRect(x + 2, y + 2, cellW - 4, cellH - 4);

      if (rng.next() < 0.12) {
        col.fillStyle = `rgb(${Math.round(shade - 18)}, ${Math.round(shade - 16)}, ${Math.round(shade - 14)})`;
        col.fillRect(x + 12, y + 12, cellW - 24, cellH - 24);
        met.fillStyle = '#5c5c5c';
        met.fillRect(x + 12, y + 12, cellW - 24, cellH - 24);
      }

      // Airflow-aligned atmospheric reentry soot & rain streaks
      for (let s = 0; s < 10; s++) {
        const sx = x + rng.range(6, cellW - 6);
        const sw = rng.range(3, 18);
        const sh = rng.range(cellH * 0.25, cellH * 0.96);
        const grad = col.createLinearGradient(0, y + 2, 0, y + sh);
        grad.addColorStop(0, `rgba(48, 52, 56, ${rng.range(0.06, 0.22)})`);
        grad.addColorStop(1, 'rgba(48, 52, 56, 0)');
        col.fillStyle = grad;
        col.fillRect(sx, y + 2, sw, sh);
      }

      if (rng.next() < 0.20) {
        col.fillStyle = 'rgba(42, 46, 50, 0.42)';
        col.fillRect(x + 18, y + cellH - 26, 40, 5);
        col.fillStyle = 'rgba(186, 134, 38, 0.52)';
        col.fillRect(x + 18, y + cellH - 35, 16, 5);
      }
    }
  }

  col.strokeStyle = 'rgba(46, 51, 56, 0.28)';
  col.lineWidth = 2;
  rough.strokeStyle = 'rgb(225,225,225)';
  rough.lineWidth = 4;
  for (let i = 0; i <= gridX; i++) {
    const x = i * cellW;
    col.beginPath(); col.moveTo(x, 0); col.lineTo(x, size); col.stroke();
    rough.beginPath(); rough.moveTo(x, 0); rough.lineTo(x, size); rough.stroke();
  }
  for (let j = 0; j <= gridY; j++) {
    const y = j * cellH;
    col.beginPath(); col.moveTo(0, y); col.lineTo(size, y); col.stroke();
    rough.beginPath(); rough.moveTo(0, y); rough.lineTo(size, y); rough.stroke();
  }

  // Fast heightfield calculation (sample noise sparsely for snappy startup!)
  for (let y = 0; y < size; y++) {
    const ly = y % cellH;
    const seamY = ly < 3.5 || ly > cellH - 3.5;
    const bevY = ly < 7.5 || ly > cellH - 7.5;
    for (let x = 0; x < size; x++) {
      const lx = x % cellW;
      const seam = seamY || lx < 3.5 || lx > cellW - 3.5;
      const bev = !seam && (bevY || lx < 7.5 || lx > cellW - 7.5);
      let h = 0.68 + ((Math.sin(x * 0.04) * Math.cos(y * 0.04)) * 0.03);
      if (seam) h = 0.1;
      else if (bev) h -= 0.09;
      heights[y * size + x] = h;
    }
  }

  // Countersunk fastener rivets
  for (let gy = 0; gy < gridY; gy++) {
    for (let gx = 0; gx < gridX; gx++) {
      const x0 = gx * cellW;
      const y0 = gy * cellH;
      for (let k = 0.1; k <= 0.91; k += 0.2) {
        const rx = Math.round(x0 + k * cellW);
        for (const ry of [Math.round(y0 + 11), Math.round(y0 + cellH - 11)]) {
          col.fillStyle = 'rgba(54, 60, 66, 0.55)';
          col.beginPath(); col.arc(rx, ry, 2.4, 0, Math.PI * 2); col.fill();
          heights[ry * size + rx] = 0.22;
        }
      }
    }
  }

  const normC = heightToNormalCanvas(heights, size, 3.8);
  return {
    map: configureTex(colC, { srgb: true, repeat: [1.0, 1.0], maxAniso }),
    normalMap: configureTex(normC, { repeat: [1.0, 1.0], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [1.0, 1.0], maxAniso }),
    metalnessMap: configureTex(metC, { repeat: [1.0, 1.0], maxAniso }),
  };
}

function createRangerMarkingTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(1024, 256);
  ctx.clearRect(0, 0, 1024, 256);

  // Clean NASA/Endurance dark charcoal decal bar
  ctx.fillStyle = 'rgba(28, 34, 40, 0.92)';
  ctx.fillRect(32, 34, 62, 6);
  ctx.fillRect(32, 46, 26, 6);

  ctx.fillStyle = 'rgba(24, 29, 34, 0.9)';
  ctx.font = '700 84px "Helvetica Neue", Arial, sans-serif';
  ctx.letterSpacing = '8px';
  ctx.fillText('RANGER', 30, 148);

  ctx.fillStyle = '#c84b31';
  ctx.fillRect(465, 82, 16, 68);

  ctx.fillStyle = 'rgba(28, 34, 40, 0.9)';
  ctx.font = '700 84px "SF Mono", "Menlo", monospace';
  ctx.fillText('01', 500, 148);

  ctx.fillStyle = 'rgba(42, 48, 54, 0.78)';
  ctx.font = '600 22px "SF Mono", "Menlo", monospace';
  ctx.fillText('ENDURANCE RECON  //  SSTO-V4', 34, 196);

  // Subtle distress scratches removing paint
  const rng = new SeededRandom(808);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 42; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rng.range(0.1, 0.35)})`;
    ctx.fillRect(rng.range(0, 1024), rng.range(40, 220), rng.range(2, 24), rng.range(1, 3));
  }
  ctx.globalCompositeOperation = 'source-over';

  return configureTex(c, { srgb: true, wrap: THREE.ClampToEdgeWrapping, maxAniso });
}

function createHeatTileTextures(maxAniso: number): PBRTextureSet {
  const size = 1024;
  const rng = new SeededRandom(202);
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  col.fillStyle = '#181b1e';
  col.fillRect(0, 0, size, size);
  rough.fillStyle = '#b4b4b4';
  rough.fillRect(0, 0, size, size);

  const rows = 16;
  const cols = 8;
  const tw = size / cols;
  const th = size / rows;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (tw * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * tw + offset;
      const y = r * th;
      const base = rng.range(26, 48);
      // subtle blue/brown re-entry scorching variation
      const scorch = rng.next();
      const rr = Math.round(base + (scorch > 0.7 ? 10 : scorch < 0.25 ? -3 : 0));
      const gg = Math.round(base + (scorch > 0.7 ? 3 : 0));
      const bb = Math.round(base + (scorch < 0.25 ? 8 : 2));
      col.fillStyle = `rgb(${rr},${gg},${bb})`;
      col.fillRect(x + 2, y + 2, tw - 4, th - 4);

      const rv = Math.round(rng.range(155, 225));
      rough.fillStyle = `rgb(${rv},${rv},${rv})`;
      rough.fillRect(x + 2, y + 2, tw - 4, th - 4);

      // Tiny ceramic corner wear
      if (rng.next() < 0.25) {
        col.fillStyle = `rgba(110, 114, 118, ${rng.range(0.08, 0.25)})`;
        col.fillRect(x + 3, y + 3, rng.range(4, 14), 2);
      }

      // Write tile height
      for (let py = Math.max(0, Math.floor(y)); py < Math.min(size, Math.floor(y + th)); py++) {
        const ly = py - y;
        for (let px = Math.max(0, Math.floor(x)); px < Math.min(size, Math.floor(x + tw)); px++) {
          const lx = px - x;
          const edgeX = Math.min(lx, tw - lx);
          const edgeY = Math.min(ly, th - ly);
          const e = Math.min(edgeX, edgeY);
          const tileH = e < 2.2 ? 0.08 : e < 4.5 ? 0.55 : 0.82 + (rng.next() - 0.5) * 0.04;
          heights[py * size + px] = tileH;
        }
      }
    }
  }

  const normC = heightToNormalCanvas(heights, size, 4.2);
  return {
    map: configureTex(colC, { srgb: true, repeat: [2.4, 2.4], maxAniso }),
    normalMap: configureTex(normC, { repeat: [2.4, 2.4], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [2.4, 2.4], maxAniso }),
  };
}

function createSuitFabricTextures(maxAniso: number): PBRTextureSet {
  const size = 1024;
  const rng = new SeededRandom(303);
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  const colImg = col.createImageData(size, size);
  const roughImg = rough.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Heavy ripstop canvas micro-weave
      const wx = Math.sin((x / 4) * Math.PI * 2);
      const wy = Math.sin((y / 4) * Math.PI * 2);
      const weave = 0.5 + 0.25 * wx * wy + 0.12 * Math.sin((x + y) * 0.78);
      const ripstop = (x % 32 < 2 || y % 32 < 2) ? 0.22 : 0;
      const macro = tileableFbm(x / size, y / size, 6, 3, 73);
      const crease = Math.abs(Math.sin((x * 0.028 + macro * 1.9) * Math.PI)) * 0.14;

      const h = clamp(weave * 0.48 + ripstop + crease + macro * 0.25, 0, 1);
      heights[y * size + x] = h;

      // Utilitarian off-white/pale-grey with slight lived-in dirt
      const base = 200 + (macro - 0.5) * 34 - (ripstop > 0 ? 12 : 0) + (rng.next() - 0.5) * 6;
      const o = (y * size + x) * 4;
      colImg.data[o] = clamp(base + 3, 0, 255);
      colImg.data[o + 1] = clamp(base + 1, 0, 255);
      colImg.data[o + 2] = clamp(base - 4, 0, 255);
      colImg.data[o + 3] = 255;

      const rv = clamp(210 - ripstop * 60 + (macro - 0.5) * 35, 145, 250);
      roughImg.data[o] = rv;
      roughImg.data[o + 1] = rv;
      roughImg.data[o + 2] = rv;
      roughImg.data[o + 3] = 255;
    }
  }
  col.putImageData(colImg, 0, 0);
  rough.putImageData(roughImg, 0, 0);

  // Add subtle panel stitching lines
  col.strokeStyle = 'rgba(105, 108, 112, 0.58)';
  col.lineWidth = 2;
  col.setLineDash([7, 4]);
  for (const p of [128, 256, 384, 640, 896]) {
    col.beginPath(); col.moveTo(0, p); col.lineTo(size, p); col.stroke();
  }
  col.setLineDash([]);

  const normC = heightToNormalCanvas(heights, size, 3.6);
  return {
    map: configureTex(colC, { srgb: true, repeat: [2, 2], maxAniso }),
    normalMap: configureTex(normC, { repeat: [2, 2], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [2, 2], maxAniso }),
  };
}

function createGloveGripTextures(maxAniso: number): PBRTextureSet {
  const size = 512;
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  const colImg = col.createImageData(size, size);
  const roughImg = rough.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Micro diamond/hex silicone tactile friction pattern for EVA glove palms & fingertips
      const sx = (x / 16) * Math.PI * 2;
      const sy = (y / 16) * Math.PI * 2;
      const diamond = Math.max(0, Math.sin(sx + sy)) * Math.max(0, Math.sin(sx - sy));
      const micro = 0.5 + 0.5 * Math.sin(x * 1.15) * Math.sin(y * 1.15);
      const grime = tileableFbm(x / size, y / size, 6, 3, 91);
      const h = clamp(diamond * 0.72 + micro * 0.14 + grime * 0.14, 0, 1);
      heights[y * size + x] = h;

      const base = 24 + h * 26 + (grime - 0.5) * 10;
      const o = (y * size + x) * 4;
      colImg.data[o] = clamp(base, 0, 255);
      colImg.data[o + 1] = clamp(base + 2, 0, 255);
      colImg.data[o + 2] = clamp(base + 5, 0, 255);
      colImg.data[o + 3] = 255;

      // Raised rubber diamond pads are slightly satin-tacky; recesses are matte
      const rv = clamp(185 - h * 65 + (grime - 0.5) * 20, 95, 225);
      roughImg.data[o] = rv;
      roughImg.data[o + 1] = rv;
      roughImg.data[o + 2] = rv;
      roughImg.data[o + 3] = 255;
    }
  }
  col.putImageData(colImg, 0, 0);
  rough.putImageData(roughImg, 0, 0);

  const normC = heightToNormalCanvas(heights, size, 4.4);
  return {
    map: configureTex(colC, { srgb: true, repeat: [2, 2], maxAniso }),
    normalMap: configureTex(normC, { repeat: [2, 2], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [2, 2], maxAniso }),
  };
}

function createChronoDisplayTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 384;
  const [c, ctx] = makeCanvas(w, h);
  ctx.fillStyle = '#07141a';
  ctx.fillRect(0, 0, w, h);

  // Subtle scanlines
  ctx.fillStyle = 'rgba(70, 210, 240, 0.05)';
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);

  // Crisp outer instrument frame
  ctx.strokeStyle = 'rgba(90, 215, 245, 0.65)';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  ctx.fillStyle = '#6fe8ff';
  ctx.font = 'bold 24px monospace';
  ctx.fillText('EVA // MILLER-01', 36, 62);

  ctx.fillStyle = '#ffb347';
  ctx.font = 'bold 22px monospace';
  ctx.fillText('1.30 G', w - 122, 62);

  ctx.strokeStyle = 'rgba(90, 215, 245, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(32, 80); ctx.lineTo(w - 32, 80); ctx.stroke();

  ctx.fillStyle = '#e8f9ff';
  ctx.font = 'bold 74px monospace';
  ctx.fillText('04:58', 36, 174);

  ctx.fillStyle = '#6fe8ff';
  ctx.font = 'bold 22px monospace';
  ctx.fillText('O2  98%   PSI 4.30', 38, 232);

  ctx.fillStyle = '#4be59d';
  ctx.fillRect(38, 250, w - 110, 14);
  ctx.strokeStyle = 'rgba(111, 232, 255, 0.5)';
  ctx.strokeRect(38, 250, w - 76, 14);

  ctx.fillStyle = '#ff8b78';
  ctx.font = 'bold 24px monospace';
  ctx.fillText('TIDAL ALERT: ACTIVE', 38, 318);

  return configureTex(c, { srgb: true, wrap: THREE.ClampToEdgeWrapping, maxAniso });
}

function createSuitCarbonTextures(maxAniso: number): PBRTextureSet {
  const size = 256;
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  const img = col.createImageData(size, size);
  const rImg = rough.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const diag = ((Math.floor(x / 6) + Math.floor(y / 6)) % 2) === 0;
      const f = diag ? 0.65 + 0.25 * Math.sin(x * 0.52) : 0.45 + 0.25 * Math.sin(y * 0.52);
      heights[y * size + x] = f;
      const v = Math.round(36 + f * 24);
      const o = (y * size + x) * 4;
      img.data[o] = v;
      img.data[o + 1] = v + 2;
      img.data[o + 2] = v + 5;
      img.data[o + 3] = 255;
      const rv = Math.round(125 + (1 - f) * 65);
      rImg.data[o] = rv;
      rImg.data[o + 1] = rv;
      rImg.data[o + 2] = rv;
      rImg.data[o + 3] = 255;
    }
  }
  col.putImageData(img, 0, 0);
  rough.putImageData(rImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 2.5);
  return {
    map: configureTex(colC, { srgb: true, repeat: [3, 3], maxAniso }),
    normalMap: configureTex(normC, { repeat: [3, 3], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [3, 3], maxAniso }),
  };
}

function createSeabedTextures(maxAniso: number): PBRTextureSet {
  const size = 512;
  const rng = new SeededRandom(404);
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  const img = col.createImageData(size, size);
  const rImg = rough.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const f = tileableFbm(u, v, 8, 4, 55);
      // Mineral current sand ripples oriented across wave direction
      const ripple = 0.5 + 0.5 * Math.sin((v * 14 + f * 1.8) * Math.PI * 2);
      const grain = rng.next() * 0.12;
      const h = clamp(ripple * 0.5 + f * 0.4 + grain, 0, 1);
      heights[y * size + x] = h;

      // Dark wet basalt mineral grey-blue
      const o = (y * size + x) * 4;
      img.data[o] = Math.round(34 + h * 26);
      img.data[o + 1] = Math.round(42 + h * 30);
      img.data[o + 2] = Math.round(48 + h * 34);
      img.data[o + 3] = 255;

      const rv = Math.round(160 + h * 65);
      rImg.data[o] = rv;
      rImg.data[o + 1] = rv;
      rImg.data[o + 2] = rv;
      rImg.data[o + 3] = 255;
    }
  }
  col.putImageData(img, 0, 0);
  rough.putImageData(rImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 3.2);
  return {
    map: configureTex(colC, { srgb: true, repeat: [18, 18], maxAniso }),
    normalMap: configureTex(normC, { repeat: [18, 18], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [18, 18], maxAniso }),
  };
}

function createKaptonFoilTextures(maxAniso: number): PBRTextureSet {
  const size = 256;
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  const img = col.createImageData(size, size);
  const rImg = rough.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f1 = tileableFbm(x / size, y / size, 10, 4, 91);
      const crinkle = Math.abs(f1 - 0.5) * 2.0;
      heights[y * size + x] = 1 - crinkle;
      const o = (y * size + x) * 4;
      img.data[o] = Math.round(215 + (1 - crinkle) * 35);
      img.data[o + 1] = Math.round(158 + (1 - crinkle) * 38);
      img.data[o + 2] = Math.round(45 + (1 - crinkle) * 20);
      img.data[o + 3] = 255;
      const rv = Math.round(58 + crinkle * 62);
      rImg.data[o] = rv;
      rImg.data[o + 1] = rv;
      rImg.data[o + 2] = rv;
      rImg.data[o + 3] = 255;
    }
  }
  col.putImageData(img, 0, 0);
  rough.putImageData(rImg, 0, 0);
  const normC = heightToNormalCanvas(heights, size, 6.2);
  return {
    map: configureTex(colC, { srgb: true, repeat: [2, 2], maxAniso }),
    normalMap: configureTex(normC, { repeat: [2, 2], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [2, 2], maxAniso }),
  };
}

function createWaterFoamTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n1 = tileableFbm(u, v, 6, 4, 11);
      const n2 = tileableFbm(u + 0.37, v + 0.19, 14, 4, 47);
      const web = Math.pow(clamp(1 - Math.abs(n1 - 0.5) * 3.8, 0, 1), 1.6);
      const froth = Math.pow(clamp(n2 * 1.15 - 0.15, 0, 1), 1.5);
      const val = clamp(web * 0.65 + froth * 0.58, 0, 1);
      const byte = Math.round(val * 255);
      const o = (y * size + x) * 4;
      img.data[o] = byte;
      img.data[o + 1] = byte;
      img.data[o + 2] = byte;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, { repeat: [1, 1], maxAniso });
}

function createWaterNoiseTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const r = tileableFbm(u, v, 6, 4, 3);
      const g = tileableFbm(u, v, 12, 3, 29);
      const b = tileableFbm(u, v, 24, 2, 67);
      const o = (y * size + x) * 4;
      img.data[o] = Math.round(r * 255);
      img.data[o + 1] = Math.round(g * 255);
      img.data[o + 2] = Math.round(b * 255);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTex(c, { repeat: [1, 1], maxAniso });
}

function createMistSpriteTexture(): THREE.CanvasTexture {
  const size = 256;
  const [c, ctx] = makeCanvas(size, size);
  const rng = new SeededRandom(707);
  ctx.clearRect(0, 0, size, size);

  // Soft overlapping multi-puff organic cloud alpha — never a hard circular dot
  for (let i = 0; i < 18; i++) {
    const angle = rng.range(0, Math.PI * 2);
    const dist = rng.range(0, size * 0.22);
    const cx = size * 0.5 + Math.cos(angle) * dist;
    const cy = size * 0.5 + Math.sin(angle) * dist;
    const rad = rng.range(size * 0.16, size * 0.32);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const a = rng.range(0.08, 0.18);
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.5, `rgba(245,250,255,${a * 0.52})`);
    g.addColorStop(1, 'rgba(240,248,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  return configureTex(c, { srgb: true, wrap: THREE.ClampToEdgeWrapping });
}

function createSparkSpriteTexture(): THREE.CanvasTexture {
  const size = 64;
  const [c, ctx] = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,220,145,0.9)');
  g.addColorStop(0.6, 'rgba(255,130,30,0.3)');
  g.addColorStop(1, 'rgba(255,80,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return configureTex(c, { srgb: true, wrap: THREE.ClampToEdgeWrapping });
}

function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const [c, ctx] = makeCanvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(235,248,255,0.75)');
  g.addColorStop(0.52, 'rgba(180,220,255,0.18)');
  g.addColorStop(1, 'rgba(150,200,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return configureTex(c, { srgb: true, wrap: THREE.ClampToEdgeWrapping });
}

export function createTextureLibrary(maxAniso: number): TextureLibrary {
  const aniso = Math.min(maxAniso, 8);
  const rangerHull = createRangerHullTextures(aniso);
  const rangerMarking = createRangerMarkingTexture(aniso);
  const heatTiles = createHeatTileTextures(aniso);
  const suitFabric = createSuitFabricTextures(aniso);
  const suitCarbon = createSuitCarbonTextures(aniso);
  const gloveGrip = createGloveGripTextures(aniso);
  const chronoDisplay = createChronoDisplayTexture(aniso);
  const seabed = createSeabedTextures(aniso);
  const kaptonFoil = createKaptonFoilTextures(aniso);
  const waterFoam = createWaterFoamTexture(aniso);
  const waterNoise = createWaterNoiseTexture(aniso);
  const mistSprite = createMistSpriteTexture();
  const sparkSprite = createSparkSpriteTexture();
  const glowSprite = createGlowSpriteTexture();

  const allTex: THREE.Texture[] = [
    rangerHull.map, rangerHull.normalMap, rangerHull.roughnessMap, rangerHull.metalnessMap!,
    rangerMarking,
    heatTiles.map, heatTiles.normalMap, heatTiles.roughnessMap,
    suitFabric.map, suitFabric.normalMap, suitFabric.roughnessMap,
    suitCarbon.map, suitCarbon.normalMap, suitCarbon.roughnessMap,
    gloveGrip.map, gloveGrip.normalMap, gloveGrip.roughnessMap,
    chronoDisplay,
    seabed.map, seabed.normalMap, seabed.roughnessMap,
    kaptonFoil.map, kaptonFoil.normalMap, kaptonFoil.roughnessMap,
    waterFoam, waterNoise, mistSprite, sparkSprite, glowSprite,
  ];

  return {
    rangerHull,
    rangerMarking,
    heatTiles,
    suitFabric,
    suitCarbon,
    gloveGrip,
    chronoDisplay,
    seabed,
    kaptonFoil,
    waterFoam,
    waterNoise,
    mistSprite,
    sparkSprite,
    glowSprite,
    dispose: () => {
      for (const t of allTex) t.dispose();
    },
  };
}
