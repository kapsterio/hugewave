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
  compositeScuff: PBRTextureSet;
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
  heights.fill(0.70);

  // Warm weathered ivory-ceramic aerospace base (matches reference Interstellar Ranger!)
  col.fillStyle = '#d4cfc4';
  col.fillRect(0, 0, size, size);
  // Gritty matte-satin weathered ceramic baseline roughness (0.72..0.92, NEVER glossy bathroom tile!)
  rough.fillStyle = '#c8c8c8';
  rough.fillRect(0, 0, size, size);
  met.fillStyle = '#242424';
  met.fillRect(0, 0, size, size);

  // Large realistic aerospace fuselage skin plates (fewer rows -> big sleek plates, NOT tiny bricks!)
  const rows = 6;
  const rowH = size / rows;
  const panelRects: Array<{ x: number; y: number; w: number; h: number }> = [];

  for (let r = 0; r < rows; r++) {
    const y = Math.round(r * rowH);
    const h = Math.round((r + 1) * rowH) - y;
    let x = 0;
    const stagger = (r % 2) * 190;
    let colIdx = 0;
    while (x < size) {
      const baseW = colIdx === 0 && stagger > 0 ? stagger : Math.round(rng.range(360, 620));
      const w = Math.min(baseW, size - x);
      panelRects.push({ x, y, w, h });
      x += w;
      colIdx++;
    }
  }

  for (const p of panelRects) {
    const shade = rng.range(198, 224);
    const warm = rng.range(2, 8);
    const isDarkAlloy = rng.next() < 0.08;
    const isScorched = rng.next() < 0.14;
    const baseR = isDarkAlloy ? shade - 36 : isScorched ? shade - 14 : shade + warm;
    const baseG = isDarkAlloy ? shade - 34 : isScorched ? shade - 17 : shade + warm * 0.65;
    const baseB = isDarkAlloy ? shade - 30 : isScorched ? shade - 24 : shade - 4;

    // Subtle directional panel weathering gradient (reentry heat & oxidation)
    const pGrad = col.createLinearGradient(p.x, p.y, p.x + p.w, p.y + p.h);
    pGrad.addColorStop(0, `rgb(${Math.round(baseR + 5)}, ${Math.round(baseG + 5)}, ${Math.round(baseB + 3)})`);
    pGrad.addColorStop(1, `rgb(${Math.round(baseR - 11)}, ${Math.round(baseG - 12)}, ${Math.round(baseB - 13)})`);
    col.fillStyle = pGrad;
    col.fillRect(p.x + 1, p.y + 1, p.w - 2, p.h - 2);

    // Matte gritty ceramic vs slightly more metallic alloy hatch roughness
    const rv = Math.round(isDarkAlloy ? rng.range(135, 185) : rng.range(178, 232));
    rough.fillStyle = `rgb(${rv},${rv},${rv})`;
    rough.fillRect(p.x + 1, p.y + 1, p.w - 2, p.h - 2);

    const mv = isDarkAlloy ? Math.round(rng.range(105, 155)) : Math.round(rng.range(18, 48));
    met.fillStyle = `rgb(${mv},${mv},${mv})`;
    met.fillRect(p.x + 1, p.y + 1, p.w - 2, p.h - 2);

    // Crisp thin aerospace panel seam groove + subtle edge patina (NO thick brick mortar!)
    col.strokeStyle = 'rgba(28, 30, 32, 0.56)';
    col.lineWidth = 2.5;
    col.strokeRect(p.x + 1.5, p.y + 1.5, p.w - 3, p.h - 3);
    col.strokeStyle = 'rgba(48, 44, 38, 0.16)';
    col.lineWidth = 8;
    col.strokeRect(p.x + 5, p.y + 5, p.w - 10, p.h - 10);

    // Chipped paint edge-wear exposing bare worn titanium/primer along panel lips!
    const chipCount = Math.floor(rng.range(6, 16));
    for (let ch = 0; ch < chipCount; ch++) {
      const edgeSide = Math.floor(rng.range(0, 4));
      const cx = edgeSide < 2 ? p.x + rng.range(6, Math.max(8, p.w - 6)) : (edgeSide === 2 ? p.x + 4 : p.x + p.w - 8);
      const cy = edgeSide >= 2 ? p.y + rng.range(6, Math.max(8, p.h - 6)) : (edgeSide === 0 ? p.y + 4 : p.y + p.h - 8);
      const cw = rng.range(4, 18);
      const chh = rng.range(2, 7);
      col.fillStyle = rng.next() < 0.55 ? 'rgba(46, 48, 50, 0.65)' : 'rgba(135, 140, 144, 0.55)';
      col.fillRect(cx, cy, cw, chh);
      met.fillStyle = 'rgba(195,195,195,0.75)';
      met.fillRect(cx, cy, cw, chh);
      rough.fillStyle = 'rgba(95,95,95,0.75)';
      rough.fillRect(cx, cy, cw, chh);
    }

    // Heavy atmospheric reentry scorching, soot & salt-rain oil streaks bleeding off seams!
    const streakCount = Math.floor(rng.range(10, 22));
    for (let s = 0; s < streakCount; s++) {
      const sx = p.x + rng.range(5, Math.max(8, p.w - 5));
      const sw = rng.range(3, 24);
      const sh = rng.range(p.h * 0.25, p.h * 0.96);
      const isRusty = rng.next() < 0.28;
      const grad = col.createLinearGradient(0, p.y + 2, 0, p.y + sh);
      grad.addColorStop(0, isRusty ? `rgba(68, 52, 38, ${rng.range(0.14, 0.34)})` : `rgba(26, 28, 30, ${rng.range(0.12, 0.36)})`);
      grad.addColorStop(0.45, `rgba(42, 42, 40, ${rng.range(0.05, 0.16)})`);
      grad.addColorStop(1, 'rgba(42, 42, 40, 0)');
      col.fillStyle = grad;
      col.fillRect(sx, p.y + 2, sw, sh);

      // Soot streaks are very matte
      rough.fillStyle = `rgba(242,242,242,${rng.range(0.18, 0.38)})`;
      rough.fillRect(sx, p.y + 2, sw, sh * 0.8);
    }

    // Fine abrasive scuff scratches exposing dark primer & raw brushed alloy
    for (let sc = 0; sc < 10; sc++) {
      const x1 = p.x + rng.range(8, Math.max(10, p.w - 8));
      const y1 = p.y + rng.range(8, Math.max(10, p.h - 8));
      const ang = rng.range(-0.45, 0.45);
      const len = rng.range(10, 52);
      const darkScratch = rng.next() < 0.5;
      col.strokeStyle = darkScratch ? `rgba(34, 36, 38, ${rng.range(0.18, 0.42)})` : `rgba(218, 216, 210, ${rng.range(0.18, 0.38)})`;
      col.lineWidth = rng.range(0.8, 2.2);
      col.beginPath();
      col.moveTo(x1, y1);
      col.lineTo(x1 + Math.cos(ang) * len, y1 + Math.sin(ang) * len);
      col.stroke();
      met.strokeStyle = 'rgba(210,210,210,0.55)';
      met.beginPath();
      met.moveTo(x1, y1);
      met.lineTo(x1 + Math.cos(ang) * len, y1 + Math.sin(ang) * len);
      met.stroke();
    }

    // Aerospace maintenance stencils, inspection hatch outlines & technical markings
    if (rng.next() < 0.30 && p.w > 170) {
      col.fillStyle = 'rgba(28, 32, 36, 0.58)';
      col.fillRect(p.x + 18, p.y + p.h - 24, 42, 4);
      col.fillRect(p.x + 18, p.y + p.h - 17, 24, 3);
      col.fillStyle = 'rgba(178, 122, 34, 0.62)';
      col.fillRect(p.x + 18, p.y + p.h - 33, 18, 4);
    }

    // Write recessed panel seam grooves, bevels & gritty ceramic micro-pitting into heightfield!
    const x0 = Math.max(0, p.x);
    const y0 = Math.max(0, p.y);
    const x1 = Math.min(size, p.x + p.w);
    const y1 = Math.min(size, p.y + p.h);
    const panelH = 0.68 + rng.range(-0.04, 0.04);
    for (let py = y0; py < y1; py++) {
      const dy = Math.min(py - y0, y1 - 1 - py);
      for (let px = x0; px < x1; px++) {
        const dx = Math.min(px - x0, x1 - 1 - px);
        const edge = Math.min(dx, dy);
        // Coarse grit + pitted ceramic micro-roughness (breaks up clean specular reflections!)
        const micro =
          Math.sin(px * 0.27 + py * 0.13) * 0.018 +
          Math.cos(px * 0.61 - py * 0.53) * 0.014 +
          ((Math.sin(px * 12.9898 + py * 78.233) * 43758.5453) % 1) * 0.016;
        let h = panelH + micro;
        if (edge < 3) h = 0.06;
        else if (edge < 7) h -= 0.12 * (1 - (edge - 3) / 4);
        heights[py * size + px] = h;
      }
    }

    // Crisp countersunk aerospace fasteners + oil-grime streak underneath each rivet!
    const step = 44;
    for (let rx = p.x + 16; rx < p.x + p.w - 14; rx += step) {
      for (const ry of [p.y + 11, p.y + p.h - 11]) {
        if (rx >= 3 && rx < size - 3 && ry >= 3 && ry < size - 3) {
          col.fillStyle = 'rgba(28, 30, 32, 0.72)';
          col.beginPath(); col.arc(rx, ry, 2.5, 0, Math.PI * 2); col.fill();
          if (rng.next() < 0.45) {
            col.fillStyle = 'rgba(34, 34, 32, 0.24)';
            col.fillRect(rx - 1.5, ry + 2, 3, rng.range(8, 28));
          }
          heights[ry * size + rx] = 0.18;
          heights[ry * size + rx + 1] = 0.30;
          heights[(ry + 1) * size + rx] = 0.30;
        }
      }
    }
  }

  // Heavy macro atmospheric weathering, salt-spray crusts & reentry soot blotches across entire hull
  for (let i = 0; i < 140; i++) {
    const cx = rng.range(0, size);
    const cy = rng.range(0, size);
    const rad = rng.range(45, 230);
    const g = col.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const dark = rng.next() < 0.72;
    g.addColorStop(0, dark ? `rgba(32,33,31,${rng.range(0.05, 0.17)})` : `rgba(218,214,204,${rng.range(0.03, 0.09)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    col.fillStyle = g;
    col.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

    if (dark) {
      const rg = rough.createRadialGradient(cx, cy, 0, cx, cy, rad);
      rg.addColorStop(0, 'rgba(245,245,245,0.22)');
      rg.addColorStop(1, 'rgba(245,245,245,0)');
      rough.fillStyle = rg;
      rough.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
  }

  // Fine speckled surface grit pass (salt flecks + micro-pitting)
  for (let i = 0; i < 4500; i++) {
    const gx = rng.range(0, size);
    const gy = rng.range(0, size);
    const gs = rng.range(1, 3.2);
    const dark = rng.next() < 0.68;
    col.fillStyle = dark ? `rgba(26,28,28,${rng.range(0.10, 0.28)})` : `rgba(224,220,210,${rng.range(0.08, 0.22)})`;
    col.fillRect(gx, gy, gs, gs);
  }

  const normC = heightToNormalCanvas(heights, size, 5.4);
  return {
    map: configureTex(colC, { srgb: true, repeat: [1.0, 1.0], maxAniso }),
    normalMap: configureTex(normC, { repeat: [1.0, 1.0], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [1.0, 1.0], maxAniso }),
    metalnessMap: configureTex(metC, { repeat: [1.0, 1.0], maxAniso }),
  };
}

function createRangerMarkingTexture(maxAniso: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(1024, 320);
  ctx.clearRect(0, 0, 1024, 320);

  // Reference-inspired weathered NASA circular mission badge on left
  ctx.save();
  ctx.translate(110, 152);
  ctx.fillStyle = 'rgba(24, 58, 118, 0.88)';
  ctx.beginPath();
  ctx.arc(0, 0, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(218, 214, 206, 0.72)';
  ctx.lineWidth = 4;
  ctx.stroke();
  // Red orbital chevron swoop
  ctx.strokeStyle = 'rgba(196, 52, 42, 0.90)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(-48, 22);
  ctx.quadraticCurveTo(4, -38, 52, -16);
  ctx.stroke();
  ctx.fillStyle = 'rgba(232, 228, 220, 0.92)';
  ctx.font = '700 26px "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NASA', 0, 10);
  ctx.restore();

  // Technical stencil header bar + bold weathered "01" (matching reference flank marking!)
  ctx.fillStyle = 'rgba(24, 27, 30, 0.88)';
  ctx.font = '700 38px "SF Mono", "Menlo", monospace';
  ctx.fillText('RANGER // SSTO', 208, 112);

  ctx.fillStyle = 'rgba(20, 23, 26, 0.92)';
  ctx.font = '800 132px "Helvetica Neue", Arial, sans-serif';
  ctx.fillText('01', 204, 236);

  ctx.fillStyle = 'rgba(176, 56, 38, 0.88)';
  ctx.fillRect(382, 134, 14, 102);

  ctx.fillStyle = 'rgba(34, 38, 42, 0.80)';
  ctx.font = '700 24px "SF Mono", "Menlo", monospace';
  ctx.fillText('ENDURANCE RECON', 418, 168);
  ctx.fillText('NO STEP // RCS VENT', 418, 204);
  ctx.fillRect(418, 220, 280, 5);

  // Heavy paint chipping & weather erosion scratches so stencil looks painted on old hull!
  const rng = new SeededRandom(808);
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rng.range(0.15, 0.58)})`;
    ctx.fillRect(rng.range(30, 760), rng.range(50, 270), rng.range(2, 26), rng.range(1, 5));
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
      // Heavy tactile Interstellar NASA Orthofabric / Nomex ripstop canvas weave + crisp micro-creases!
      const twill = 0.5 + 0.38 * Math.sin((x * 0.92 + y * 0.92) * 1.45) * Math.cos((x - y) * 0.52);
      const yarnCross = 0.5 + 0.34 * Math.sin(x * 1.32) * Math.sin(y * 1.32);
      const ripThread = (x % 28 < 2 || y % 28 < 2) ? 0.18 : 0.0;
      const macro = tileableFbm(x / size, y / size, 5, 4, 73);
      const grime = tileableFbm(x / size, y / size, 12, 4, 19);
      // Crisp multi-directional wrinkled canvas cloth micro-folds!
      const foldWaveA = Math.sin((x * 0.015 + y * 0.028 + macro * 4.2) * Math.PI);
      const foldWaveB = Math.sin((-x * 0.024 + y * 0.018 + grime * 3.5) * Math.PI);
      const crease = (1.0 - Math.abs(foldWaveA)) * 0.28 + (1.0 - Math.abs(foldWaveB)) * 0.16;
      const foldDark = Math.pow(Math.abs(foldWaveA), 2.4) * 20.0 + Math.pow(Math.abs(foldWaveB), 2.6) * 12.0;

      const h = clamp(twill * 0.30 + yarnCross * 0.20 + ripThread + crease + macro * 0.18, 0, 1);
      heights[y * size + x] = h;

      // Grounded lived-in warm stone-ivory heavy canvas (higher contrast in micro-creases!)
      const base =
        196
        + (macro - 0.5) * 34
        + (grime - 0.5) * 24
        - foldDark
        - ripThread * 22
        + (rng.next() - 0.5) * 9;
      const o = (y * size + x) * 4;
      colImg.data[o] = clamp(base + 5, 0, 255);
      colImg.data[o + 1] = clamp(base + 2, 0, 255);
      colImg.data[o + 2] = clamp(base - 8, 0, 255);
      colImg.data[o + 3] = 255;

      // Dead-matte heavy woven canvas (0.91..1.00 roughness — ZERO plastic specular glare!)
      const rv = clamp(244 - ripThread * 12 + (macro - 0.5) * 18 + (grime - 0.5) * 12, 230, 255);
      roughImg.data[o] = rv;
      roughImg.data[o + 1] = rv;
      roughImg.data[o + 2] = rv;
      roughImg.data[o + 3] = 255;
    }
  }
  col.putImageData(colImg, 0, 0);
  rough.putImageData(roughImg, 0, 0);

  // Subtle dusty/oil patina blotches for lived-in field expedition feel
  for (let i = 0; i < 48; i++) {
    const cx = rng.range(0, size);
    const cy = rng.range(0, size);
    const rad = rng.range(30, 135);
    const g = col.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, `rgba(62, 58, 50, ${rng.range(0.05, 0.15)})`);
    g.addColorStop(1, 'rgba(62, 58, 50, 0)');
    col.fillStyle = g;
    col.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Heavy double-needle pressure-suit tailored seam stitching
  col.strokeStyle = 'rgba(72, 70, 64, 0.42)';
  col.lineWidth = 2.0;
  col.setLineDash([6, 4]);
  for (const p of [256, 768]) {
    col.beginPath(); col.moveTo(0, p); col.lineTo(size, p); col.stroke();
    col.beginPath(); col.moveTo(0, p + 6); col.lineTo(size, p + 6); col.stroke();
  }
  col.setLineDash([]);

  const normC = heightToNormalCanvas(heights, size, 5.8);
  return {
    map: configureTex(colC, { srgb: true, repeat: [3.2, 3.2], maxAniso }),
    normalMap: configureTex(normC, { repeat: [3.2, 3.2], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [3.2, 3.2], maxAniso }),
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

function createCompositeScuffTextures(maxAniso: number): PBRTextureSet {
  const size = 512;
  const rng = new SeededRandom(515);
  const [colC, col] = makeCanvas(size, size);
  const [roughC, rough] = makeCanvas(size, size);
  const heights = new Float32Array(size * size);

  const img = col.createImageData(size, size);
  const rImg = rough.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const macro = tileableFbm(u, v, 5, 4, 31);
      const micro = tileableFbm(u, v, 18, 3, 67);
      const grain = (rng.next() - 0.5) * 0.10;
      const h = clamp(0.5 + (macro - 0.5) * 0.25 + (micro - 0.5) * 0.18 + grain, 0, 1);
      heights[y * size + x] = h;

      // Clean grid-free weathered aerospace fiberglass / matte composite patina!
      const base = 220 + (macro - 0.5) * 26 + (micro - 0.5) * 16 + grain * 18;
      const o = (y * size + x) * 4;
      img.data[o] = clamp(base + 3, 0, 255);
      img.data[o + 1] = clamp(base + 1, 0, 255);
      img.data[o + 2] = clamp(base - 4, 0, 255);
      img.data[o + 3] = 255;

      const rv = clamp(168 + (macro - 0.5) * 48 + (micro - 0.5) * 26, 118, 236);
      rImg.data[o] = rv;
      rImg.data[o + 1] = rv;
      rImg.data[o + 2] = rv;
      rImg.data[o + 3] = 255;
    }
  }
  col.putImageData(img, 0, 0);
  rough.putImageData(rImg, 0, 0);

  // Subtle fine scuff marks & soft weathering smudges (NO panel grid!)
  for (let i = 0; i < 65; i++) {
    const x1 = rng.range(0, size);
    const y1 = rng.range(0, size);
    const ang = rng.range(0, Math.PI * 2);
    const len = rng.range(6, 26);
    col.strokeStyle = rng.next() < 0.65 ? `rgba(60, 62, 64, ${rng.range(0.08, 0.22)})` : `rgba(240, 238, 232, ${rng.range(0.08, 0.18)})`;
    col.lineWidth = rng.range(0.6, 1.5);
    col.beginPath();
    col.moveTo(x1, y1);
    col.lineTo(x1 + Math.cos(ang) * len, y1 + Math.sin(ang) * len);
    col.stroke();
  }

  const normC = heightToNormalCanvas(heights, size, 1.8);
  return {
    map: configureTex(colC, { srgb: true, repeat: [1.5, 1.5], maxAniso }),
    normalMap: configureTex(normC, { repeat: [1.5, 1.5], maxAniso }),
    roughnessMap: configureTex(roughC, { repeat: [1.5, 1.5], maxAniso }),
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
  const compositeScuff = createCompositeScuffTextures(aniso);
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
    compositeScuff.map, compositeScuff.normalMap, compositeScuff.roughnessMap,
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
    compositeScuff,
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
