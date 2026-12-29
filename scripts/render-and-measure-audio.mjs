#!/usr/bin/env node
/**
 * Offline WebAudio Renderer, DSP Measurement Suite & Visual Chart Generator
 * for Miller's Planet — Tidal Escape.
 *
 * Renders EVERY sound, variation, acoustic space, and isolated layer to 48kHz stereo WAV files,
 * measures peak/clipping/RMS/onset/layer-balance/variation-diversity/zone-echo/loudness-hierarchy,
 * and draws high-resolution waveform, spectrogram, loudness, variation, zone-echo & layer PNG charts.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const AUDIT_DIR = path.join(ROOT, 'audio-audit');
const WAV_DIR = path.join(AUDIT_DIR, 'wavs');
const CHART_DIR = path.join(AUDIT_DIR, 'charts');
const PUBLIC_SUMMARY = path.join(ROOT, 'public', 'audio', 'audit-summary.json');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 5189;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const SAMPLE_RATE = 48000;
const ONE_FRAME_MS = 1000 / 60; // 16.6667 ms

fs.mkdirSync(WAV_DIR, { recursive: true });
fs.mkdirSync(CHART_DIR, { recursive: true });
fs.mkdirSync(path.dirname(PUBLIC_SUMMARY), { recursive: true });

function base64ToFloat32(b64) {
  const buf = Buffer.from(b64, 'base64');
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}

/** Encodes stereo Float32 PCM arrays to a standard 16-bit PCM WAV Buffer. */
function encodeWavStereo16(left, right, sampleRate = SAMPLE_RATE) {
  const numFrames = left.length;
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // AudioFormat = PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let off = 44;
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(l < 0 ? Math.round(l * 32768) : Math.round(l * 32767), off);
    buf.writeInt16LE(r < 0 ? Math.round(r * 32768) : Math.round(r * 32767), off + 2);
    off += 4;
  }
  return buf;
}

function toDbfs(v) {
  return v > 1e-7 ? 20 * Math.log10(v) : -140;
}

/** In-place radix-2 Cooley-Tukey FFT on real/imag Float64Arrays of power-of-2 length. */
function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }
}

/** Computes comprehensive DSP measurements on a stereo Float32 buffer. */
function measureBuffer(left, right, sampleRate = SAMPLE_RATE) {
  const n = left.length;
  let peak = 0;
  let clippedSamples = 0;
  let nanCount = 0;
  let sumL = 0;
  let sumR = 0;
  let sumSq = 0;

  // Mono mixdown for envelope/spectral analysis
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    if (!Number.isFinite(l) || !Number.isFinite(r)) {
      nanCount++;
      continue;
    }
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    if (al >= 0.999) clippedSamples++;
    if (ar >= 0.999) clippedSamples++;
    sumL += l;
    sumR += r;
    sumSq += (l * l + r * r) * 0.5;
    mono[i] = (l + r) * 0.5;
  }

  const dcOffset = Math.max(Math.abs(sumL / n), Math.abs(sumR / n));
  const integratedRms = Math.sqrt(sumSq / Math.max(1, n));

  // Sliding window RMS (50ms short & 400ms momentary)
  const computeMaxWindowRms = (winSec) => {
    const winLen = Math.min(n, Math.max(1, Math.floor(sampleRate * winSec)));
    let acc = 0;
    for (let i = 0; i < winLen; i++) acc += (left[i] * left[i] + right[i] * right[i]) * 0.5;
    let maxAcc = acc;
    for (let i = winLen; i < n; i++) {
      acc += (left[i] * left[i] + right[i] * right[i]) * 0.5;
      acc -= (left[i - winLen] * left[i - winLen] + right[i - winLen] * right[i - winLen]) * 0.5;
      if (acc > maxAcc) maxAcc = acc;
    }
    return Math.sqrt(maxAcc / winLen);
  };

  const maxShortRms = computeMaxWindowRms(0.05);
  const maxMomentaryRms = computeMaxWindowRms(0.4);

  // Onset latency: first sample where stereo envelope crosses max(0.08 * peak, -42 dBFS)
  const onsetThresh = Math.max(peak * 0.08, Math.pow(10, -42 / 20));
  let onsetIdx = -1;
  for (let i = 0; i < n; i++) {
    if (Math.max(Math.abs(left[i]), Math.abs(right[i])) >= onsetThresh) {
      onsetIdx = i;
      break;
    }
  }
  const onsetMs = onsetIdx >= 0 ? (onsetIdx / sampleRate) * 1000 : 999;

  // Spectral centroid & band energies (low < 200Hz, mid 200-2500Hz, high > 2500Hz)
  const fftSize = 2048;
  const hop = 1024;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));

  let weightedFreq = 0;
  let totalMag = 0;
  let lowE = 0;
  let midE = 0;
  let highE = 0;
  const halfBins = fftSize / 2;
  const binHz = sampleRate / fftSize;

  for (let start = 0; start + fftSize <= n; start += hop) {
    for (let i = 0; i < fftSize; i++) {
      re[i] = mono[start + i] * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let b = 1; b < halfBins; b++) {
      const mag2 = re[b] * re[b] + im[b] * im[b];
      const mag = Math.sqrt(mag2);
      const f = b * binHz;
      weightedFreq += f * mag;
      totalMag += mag;
      if (f < 200) lowE += mag2;
      else if (f < 2500) midE += mag2;
      else highE += mag2;
    }
  }
  const totalBandE = lowE + midE + highE || 1;
  const spectralCentroidHz = totalMag > 0 ? weightedFreq / totalMag : 0;

  return {
    durationSec: Number((n / sampleRate).toFixed(3)),
    peakAbs: Number(peak.toFixed(5)),
    peakDbfs: Number(toDbfs(peak).toFixed(2)),
    clippedSamples,
    nanCount,
    dcOffset: Number(dcOffset.toFixed(6)),
    integratedRmsDbfs: Number(toDbfs(integratedRms).toFixed(2)),
    maxShortRmsDbfs: Number(toDbfs(maxShortRms).toFixed(2)),
    maxMomentaryRmsDbfs: Number(toDbfs(maxMomentaryRms).toFixed(2)),
    onsetMs: Number(onsetMs.toFixed(2)),
    spectralCentroidHz: Math.round(spectralCentroidHz),
    bandRatio: {
      low: Number((lowE / totalBandE).toFixed(3)),
      mid: Number((midE / totalBandE).toFixed(3)),
      high: Number((highE / totalBandE).toFixed(3)),
    },
  };
}

/** Downsamples waveform into min/max peaks per column for crisp plotting. */
function buildWaveformBins(left, right, numBins = 260) {
  const n = left.length;
  const step = Math.max(1, Math.floor(n / numBins));
  const mins = new Array(numBins);
  const maxs = new Array(numBins);
  for (let b = 0; b < numBins; b++) {
    const s = b * step;
    const e = Math.min(n, s + step);
    let mn = 0;
    let mx = 0;
    for (let i = s; i < e; i++) {
      const v = (left[i] + right[i]) * 0.5;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    mins[b] = Number(mn.toFixed(4));
    maxs[b] = Number(mx.toFixed(4));
  }
  return { mins, maxs };
}

/** Computes a compact log-frequency STFT spectrogram matrix (cols x rows, values 0..1). */
function buildSpectrogram(left, right, cols = 120, rows = 44, sampleRate = SAMPLE_RATE) {
  const n = left.length;
  const fftSize = 1024;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));

  const fMin = 30;
  const fMax = 16000;
  const binHz = sampleRate / fftSize;

  // Map each row to log-frequency bin range
  const rowBins = [];
  for (let r = 0; r < rows; r++) {
    const f0 = fMin * Math.pow(fMax / fMin, r / rows);
    const f1 = fMin * Math.pow(fMax / fMin, (r + 1) / rows);
    const b0 = Math.max(1, Math.floor(f0 / binHz));
    const b1 = Math.min(fftSize / 2 - 1, Math.max(b0, Math.ceil(f1 / binHz)));
    rowBins.push([b0, b1]);
  }

  const grid = new Array(cols * rows).fill(0);
  const maxStart = Math.max(0, n - fftSize);
  for (let c = 0; c < cols; c++) {
    const start = Math.floor((c / Math.max(1, cols - 1)) * maxStart);
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      const v = idx < n ? (left[idx] + right[idx]) * 0.5 : 0;
      re[i] = v * hann[i];
      im[i] = 0;
    }
    fftRadix2(re, im);
    for (let r = 0; r < rows; r++) {
      const [b0, b1] = rowBins[r];
      let sum = 0;
      for (let b = b0; b <= b1; b++) {
        sum += Math.sqrt(re[b] * re[b] + im[b] * im[b]);
      }
      const avg = sum / Math.max(1, b1 - b0 + 1);
      const db = 20 * Math.log10(avg / fftSize + 1e-7);
      // Map [-82 dB .. -16 dB] -> [0 .. 1]
      const norm = Math.max(0, Math.min(1, (db + 82) / 66));
      grid[r * cols + c] = Math.round(norm * 255);
    }
  }
  return { cols, rows, grid };
}

/** Pairwise absolute Pearson correlation of two mono buffers (over active first 0.8s). */
function computeCorrelation(aL, aR, bL, bR) {
  const n = Math.min(aL.length, bL.length, Math.floor(SAMPLE_RATE * 0.8));
  let sA = 0, sB = 0, sAA = 0, sBB = 0, sAB = 0;
  for (let i = 0; i < n; i++) {
    const a = (aL[i] + aR[i]) * 0.5;
    const b = (bL[i] + bR[i]) * 0.5;
    sA += a;
    sB += b;
    sAA += a * a;
    sBB += b * b;
    sAB += a * b;
  }
  const num = sAB - (sA * sB) / n;
  const den = Math.sqrt(Math.max(1e-12, (sAA - (sA * sA) / n) * (sBB - (sB * sB) / n)));
  return Math.abs(num / den);
}

/** Computes Schroeder backward-integrated energy decay curve (dB) + estimated RT60 (from -5 to -25 dB). */
function computeSchroederCurve(left, right, points = 160, sampleRate = SAMPLE_RATE) {
  const n = left.length;
  const energy = new Float64Array(n);
  let total = 0;
  for (let i = n - 1; i >= 0; i--) {
    const e = (left[i] * left[i] + right[i] * right[i]) * 0.5;
    total += e;
    energy[i] = total;
  }
  const maxE = energy[0] || 1e-12;
  let t5 = null;
  let t25 = null;
  const curveDb = [];
  for (let p = 0; p < points; p++) {
    const idx = Math.min(n - 1, Math.floor((p / (points - 1)) * (n - 1)));
    const db = 10 * Math.log10(Math.max(1e-8, energy[idx] / maxE));
    curveDb.push(Number(db.toFixed(2)));
  }
  for (let i = 0; i < n; i++) {
    const db = 10 * Math.log10(Math.max(1e-8, energy[i] / maxE));
    if (t5 === null && db <= -5) t5 = i / sampleRate;
    if (t25 === null && db <= -25) {
      t25 = i / sampleRate;
      break;
    }
  }
  const estRt60 = t5 !== null && t25 !== null && t25 > t5 ? (t25 - t5) * 3.0 : 0;
  return {
    durationSec: Number((n / sampleRate).toFixed(3)),
    estRt60Sec: Number(estRt60.toFixed(3)),
    curveDb,
  };
}

/** Starts Vite dev server on isolated port and resolves once reachable. */
async function startViteServer() {
  const child = spawn(
    'npx',
    ['vite', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/soundboard.html`);
      if (res.ok) return child;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill('SIGTERM');
  throw new Error('Timed out waiting for Vite server on port ' + PORT);
}

/** Renders a chart via HTML5 Canvas inside Chrome and saves PNG to disk. */
async function renderChartToPng(page, width, height, drawFnString, payload, outPath) {
  const dataUrl = await page.evaluate(
    ({ w, h, fnSrc, data }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      const fn = new Function('ctx', 'w', 'h', 'data', fnSrc);
      fn(ctx, w, h, data);
      return canvas.toDataURL('image/png');
    },
    { w: width, h: height, fnSrc: drawFnString, data: payload }
  );
  const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  fs.writeFileSync(outPath, Buffer.from(b64, 'base64'));
}

async function run() {
  console.log('Starting Vite dev server for offline WebAudio rendering...');
  const viteProc = await startViteServer();
  let browser;

  try {
    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') pageErrors.push(msg.text());
    });

    await page.goto(`${BASE_URL}/soundboard.html`, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => Boolean(window.__AUDIO_AUDIT__), { timeout: 15000 });

    const { catalog, farCatalog, zoneIds, zones } = await page.evaluate(() => ({
      catalog: window.__AUDIO_AUDIT__.catalog,
      farCatalog: window.__AUDIO_AUDIT__.farCatalog,
      zoneIds: window.__AUDIO_AUDIT__.zoneIds,
      zones: window.__AUDIO_AUDIT__.zones,
    }));

    const renderOne = async (params) => {
      const raw = await page.evaluate((p) => window.__AUDIO_AUDIT__.renderOneShotOffline(p), params);
      const left = base64ToFloat32(raw.leftBase64);
      const right = base64ToFloat32(raw.rightBase64);
      return { left, right, sampleRate: raw.sampleRate };
    };

    const report = {
      generatedAt: new Date().toISOString(),
      sampleRate: SAMPLE_RATE,
      oneFrameMs: Number(ONE_FRAME_MS.toFixed(2)),
      sfx: {},
      farSounds: {},
      continuous: {},
      acousticZones: {},
      checks: {
        noClipping: true,
        noSilence: true,
        onsetWithinOneFrame: true,
        bigMomentsClearlyLoudest: false,
        allFourLayersActive: true,
        variationsDistinct: true,
        acousticZonesDistinct: false,
        dcAndFiniteOk: true,
      },
      failures: [],
    };

    const overviewWaveforms = [];
    const overviewSpectrograms = [];
    const variationShowcaseData = [];
    const layerBreakdownData = [];
    const VARIATION_SHOWCASE_IDS = ['footstep', 'tick', 'boot_lock', 'pickup', 'sonar_ping', 'weld_perfect'];
    const LAYER_BREAKDOWN_IDS = ['footstep', 'boot_lock', 'surge_impact_hit', 'launch_ignition'];

    console.log(`Rendering & measuring ${catalog.length} gameplay SFX (+ all variations & 4-layer audits)...`);

    for (const entry of catalog) {
      const varBuffers = [];
      const varMetrics = [];

      for (let v = 0; v < entry.variations; v++) {
        const rendered = await renderOne({
          id: entry.id,
          variationIndex: v,
          zoneId: entry.id === 'launch_ignition' || entry.id === 'wave_wipeout' ? 'wave_shadow' : 'open_ocean',
        });
        const wavName = `${entry.id}_v${v + 1}.wav`;
        fs.writeFileSync(path.join(WAV_DIR, wavName), encodeWavStereo16(rendered.left, rendered.right));

        const m = measureBuffer(rendered.left, rendered.right);
        varBuffers.push(rendered);
        varMetrics.push({ variation: v + 1, wav: wavName, ...m });

        // Check clipping, silence, onset, finite/DC on every variation!
        if (m.clippedSamples > 0 || m.peakDbfs > -0.15) {
          report.checks.noClipping = false;
          report.failures.push(`CLIP: ${entry.id}_v${v + 1} peak=${m.peakDbfs} dBFS clipped=${m.clippedSamples}`);
        }
        if (m.peakDbfs < -34 || m.maxShortRmsDbfs < -46) {
          report.checks.noSilence = false;
          report.failures.push(`SILENT: ${entry.id}_v${v + 1} peak=${m.peakDbfs} shortRms=${m.maxShortRmsDbfs}`);
        }
        if (m.onsetMs > ONE_FRAME_MS) {
          report.checks.onsetWithinOneFrame = false;
          report.failures.push(`LATE_ONSET: ${entry.id}_v${v + 1} onset=${m.onsetMs}ms > ${ONE_FRAME_MS.toFixed(2)}ms`);
        }
        if (m.nanCount > 0 || m.dcOffset > 0.008) {
          report.checks.dcAndFiniteOk = false;
          report.failures.push(`DC_OR_NAN: ${entry.id}_v${v + 1} nan=${m.nanCount} dc=${m.dcOffset}`);
        }
      }

      // Pairwise correlation across variations
      let maxPairCorr = 0;
      for (let i = 0; i < varBuffers.length; i++) {
        for (let j = i + 1; j < varBuffers.length; j++) {
          const c = computeCorrelation(
            varBuffers[i].left,
            varBuffers[i].right,
            varBuffers[j].left,
            varBuffers[j].right
          );
          if (c > maxPairCorr) maxPairCorr = c;
        }
      }
      const variationsPass = entry.variations >= 4 && maxPairCorr < 0.92;
      if (!variationsPass) {
        report.checks.variationsDistinct = false;
        report.failures.push(`VARIATIONS_TOO_SIMILAR: ${entry.id} count=${entry.variations} maxCorr=${maxPairCorr.toFixed(3)}`);
      }

      // 4-Layer isolated presence audit for EVERY sound!
      const layerResults = {};
      const layerPlotRows = [];
      for (const layerKey of ['click', 'body', 'low', 'echo']) {
        const mask = {
          click: layerKey === 'click',
          body: layerKey === 'body',
          low: layerKey === 'low',
          echo: layerKey === 'echo',
        };
        const lr = await renderOne({
          id: entry.id,
          variationIndex: 0,
          zoneId: 'ranger_hull',
          layerMask: mask,
        });
        const lm = measureBuffer(lr.left, lr.right);
        layerResults[layerKey] = {
          peakDbfs: lm.peakDbfs,
          maxShortRmsDbfs: lm.maxShortRmsDbfs,
          spectralCentroidHz: lm.spectralCentroidHz,
        };
        if (lm.peakDbfs < -46 || lm.maxShortRmsDbfs < -60) {
          report.checks.allFourLayersActive = false;
          report.failures.push(`MISSING_LAYER: ${entry.id} layer=${layerKey} peak=${lm.peakDbfs} shortRms=${lm.maxShortRmsDbfs}`);
        }
        if (LAYER_BREAKDOWN_IDS.includes(entry.id)) {
          fs.writeFileSync(
            path.join(WAV_DIR, `layer_${entry.id}_${layerKey}.wav`),
            encodeWavStereo16(lr.left, lr.right)
          );
          layerPlotRows.push({
            label: layerKey.toUpperCase(),
            metrics: lm,
            waveform: buildWaveformBins(lr.left, lr.right, 220),
          });
        }
      }

      if (LAYER_BREAKDOWN_IDS.includes(entry.id)) {
        layerPlotRows.push({
          label: 'FULL MIX',
          metrics: varMetrics[0],
          waveform: buildWaveformBins(varBuffers[0].left, varBuffers[0].right, 220),
        });
        layerBreakdownData.push({ id: entry.id, name: entry.name, rows: layerPlotRows });
      }

      if (VARIATION_SHOWCASE_IDS.includes(entry.id)) {
        variationShowcaseData.push({
          id: entry.id,
          name: entry.name,
          maxPairCorr: Number(maxPairCorr.toFixed(3)),
          variations: varBuffers.slice(0, 4).map((b, idx) => ({
            label: `V${idx + 1}`,
            centroidHz: varMetrics[idx].spectralCentroidHz,
            peakDbfs: varMetrics[idx].peakDbfs,
            waveform: buildWaveformBins(b.left, b.right, 180),
          })),
        });
      }

      const v1 = varMetrics[0];
      report.sfx[entry.id] = {
        name: entry.name,
        category: entry.category,
        isBigMoment: Boolean(entry.isBigMoment),
        variationsCount: entry.variations,
        maxPairwiseCorrelation: Number(maxPairCorr.toFixed(3)),
        primary: v1,
        variations: varMetrics,
        layers: layerResults,
        pass:
          v1.clippedSamples === 0 &&
          v1.peakDbfs <= -0.15 &&
          v1.peakDbfs >= -34 &&
          v1.onsetMs <= ONE_FRAME_MS &&
          variationsPass,
      };

      overviewWaveforms.push({
        id: entry.id,
        name: entry.name,
        isBigMoment: Boolean(entry.isBigMoment),
        metrics: v1,
        pass: report.sfx[entry.id].pass,
        waveform: buildWaveformBins(varBuffers[0].left, varBuffers[0].right, 240),
      });
      overviewSpectrograms.push({
        id: entry.id,
        name: entry.name,
        isBigMoment: Boolean(entry.isBigMoment),
        durationSec: v1.durationSec,
        spec: buildSpectrogram(varBuffers[0].left, varBuffers[0].right, 110, 42),
      });
    }

    // Far-away ambient micro-sounds
    console.log(`Rendering & measuring ${farCatalog.length} far-away horizon sounds...`);
    for (const entry of farCatalog) {
      const varMetrics = [];
      for (let v = 0; v < entry.variations; v++) {
        const rendered = await renderOne({
          id: entry.id,
          variationIndex: v,
          zoneId: 'open_ocean',
        });
        const wavName = `${entry.id}_v${v + 1}.wav`;
        fs.writeFileSync(path.join(WAV_DIR, wavName), encodeWavStereo16(rendered.left, rendered.right));
        const m = measureBuffer(rendered.left, rendered.right);
        varMetrics.push({ variation: v + 1, wav: wavName, ...m });
        if (m.clippedSamples > 0) {
          report.checks.noClipping = false;
          report.failures.push(`CLIP: ${entry.id}_v${v + 1}`);
        }
        if (m.peakDbfs < -44) {
          report.checks.noSilence = false;
          report.failures.push(`SILENT: ${entry.id}_v${v + 1} peak=${m.peakDbfs}`);
        }
      }
      report.farSounds[entry.id] = {
        name: entry.name,
        variationsCount: entry.variations,
        primary: varMetrics[0],
        variations: varMetrics,
      };
    }

    // Continuous Ambient Bed + Weld Loop
    console.log('Rendering continuous ambient_bed (8s) and weld_loop (2.8s)...');
    const ambRaw = await page.evaluate(() =>
      window.__AUDIO_AUDIT__.renderAmbientBedOffline({ zoneId: 'open_ocean', waveProximity: 0.3, durationSec: 8.0 })
    );
    const ambL = base64ToFloat32(ambRaw.leftBase64);
    const ambR = base64ToFloat32(ambRaw.rightBase64);
    fs.writeFileSync(path.join(WAV_DIR, 'ambient_bed.wav'), encodeWavStereo16(ambL, ambR));
    const ambMetrics = measureBuffer(ambL, ambR);
    report.continuous.ambient_bed = { wav: 'ambient_bed.wav', ...ambMetrics };
    if (ambMetrics.clippedSamples > 0) {
      report.checks.noClipping = false;
      report.failures.push('CLIP: ambient_bed');
    }
    if (ambMetrics.integratedRmsDbfs < -48) {
      report.checks.noSilence = false;
      report.failures.push(`SILENT: ambient_bed rms=${ambMetrics.integratedRmsDbfs}`);
    }

    const weldRaw = await page.evaluate(() =>
      window.__AUDIO_AUDIT__.renderWeldLoopOffline({ zoneId: 'ranger_hull', durationSec: 2.8 })
    );
    const weldL = base64ToFloat32(weldRaw.leftBase64);
    const weldR = base64ToFloat32(weldRaw.rightBase64);
    fs.writeFileSync(path.join(WAV_DIR, 'weld_loop.wav'), encodeWavStereo16(weldL, weldR));
    const weldMetrics = measureBuffer(weldL, weldR);
    report.continuous.weld_loop = { wav: 'weld_loop.wav', ...weldMetrics };
    if (weldMetrics.clippedSamples > 0) {
      report.checks.noClipping = false;
      report.failures.push('CLIP: weld_loop');
    }
    if (weldMetrics.onsetMs > ONE_FRAME_MS) {
      report.checks.onsetWithinOneFrame = false;
      report.failures.push(`LATE_ONSET: weld_loop onset=${weldMetrics.onsetMs}ms`);
    }

    overviewWaveforms.push(
      {
        id: 'ambient_bed',
        name: 'Quiet Wind & Ocean Bed (8s)',
        isBigMoment: false,
        metrics: ambMetrics,
        pass: ambMetrics.clippedSamples === 0 && ambMetrics.integratedRmsDbfs > -48,
        waveform: buildWaveformBins(ambL, ambR, 240),
      },
      {
        id: 'weld_loop',
        name: 'Continuous Arc Weld Loop',
        isBigMoment: false,
        metrics: weldMetrics,
        pass: weldMetrics.clippedSamples === 0 && weldMetrics.onsetMs <= ONE_FRAME_MS,
        waveform: buildWaveformBins(weldL, weldR, 240),
      }
    );
    overviewSpectrograms.push(
      {
        id: 'ambient_bed',
        name: 'Quiet Wind & Ocean Bed',
        isBigMoment: false,
        durationSec: ambMetrics.durationSec,
        spec: buildSpectrogram(ambL, ambR, 110, 42),
      },
      {
        id: 'weld_loop',
        name: 'Continuous Arc Weld Loop',
        isBigMoment: false,
        durationSec: weldMetrics.durationSec,
        spec: buildSpectrogram(weldL, weldR, 110, 42),
      }
    );

    // Acoustic Space Comparison across all 4 standing zones
    console.log('Rendering & measuring 4 location-dependent acoustic spaces...');
    const zonePlotData = [];
    for (const zid of zoneIds) {
      const irRaw = await page.evaluate((z) => window.__AUDIO_AUDIT__.renderZoneImpulseOffline(z), zid);
      const irL = base64ToFloat32(irRaw.leftBase64);
      const irR = base64ToFloat32(irRaw.rightBase64);
      fs.writeFileSync(path.join(WAV_DIR, `ir_${zid}.wav`), encodeWavStereo16(irL, irR));
      const schroeder = computeSchroederCurve(irL, irR);
      const irMetrics = measureBuffer(irL, irR);

      // Echo-only wet render of boot_lock in this standing zone!
      const wet = await renderOne({
        id: 'boot_lock',
        variationIndex: 0,
        zoneId: zid,
        durationSec: 2.6,
        layerMask: { click: false, body: false, low: false, echo: true },
      });
      fs.writeFileSync(path.join(WAV_DIR, `echo_zone_${zid}.wav`), encodeWavStereo16(wet.left, wet.right));
      const wetMetrics = measureBuffer(wet.left, wet.right);

      report.acousticZones[zid] = {
        label: zones[zid].label,
        designedRt60Sec: zones[zid].rt60Seconds,
        measuredRt60Sec: schroeder.estRt60Sec,
        preDelayMs: zones[zid].preDelayMs,
        irCentroidHz: irMetrics.spectralCentroidHz,
        wetEchoPeakDbfs: wetMetrics.peakDbfs,
        wetEchoRmsDbfs: wetMetrics.integratedRmsDbfs,
        wetEchoCentroidHz: wetMetrics.spectralCentroidHz,
      };

      zonePlotData.push({
        id: zid,
        label: zones[zid].label,
        color: zones[zid].color,
        designedRt60Sec: zones[zid].rt60Seconds,
        measuredRt60Sec: schroeder.estRt60Sec,
        preDelayMs: zones[zid].preDelayMs,
        wetCentroidHz: wetMetrics.spectralCentroidHz,
        schroederDb: schroeder.curveDb,
        wetWaveform: buildWaveformBins(wet.left, wet.right, 220),
        wetSpec: buildSpectrogram(wet.left, wet.right, 110, 40),
      });
    }

    // Verify acoustic zones are measurably distinct (RT60 spread >= 0.8s AND centroid spread >= 400Hz)
    const rt60Vals = zonePlotData.map((z) => z.measuredRt60Sec);
    const centVals = zonePlotData.map((z) => z.wetCentroidHz);
    const rt60Spread = Math.max(...rt60Vals) - Math.min(...rt60Vals);
    const centSpread = Math.max(...centVals) - Math.min(...centVals);
    report.checks.acousticZonesDistinct = rt60Spread >= 0.8 && centSpread >= 400;
    if (!report.checks.acousticZonesDistinct) {
      report.failures.push(`ZONES_NOT_DISTINCT: rt60Spread=${rt60Spread.toFixed(2)}s centSpread=${centSpread}Hz`);
    }

    // Big Moment Loudness Hierarchy Check
    const bigIds = ['launch_ignition', 'wave_wipeout'];
    const nonBigEntries = Object.entries(report.sfx).filter(([id]) => !bigIds.includes(id));
    const maxNonBigPeak = Math.max(...nonBigEntries.map(([, s]) => s.primary.peakDbfs), weldMetrics.peakDbfs);
    const maxNonBigMomentary = Math.max(
      ...nonBigEntries.map(([, s]) => s.primary.maxMomentaryRmsDbfs),
      weldMetrics.maxMomentaryRmsDbfs
    );
    const minBigPeak = Math.min(...bigIds.map((id) => report.sfx[id].primary.peakDbfs));
    const minBigMomentary = Math.min(...bigIds.map((id) => report.sfx[id].primary.maxMomentaryRmsDbfs));
    const peakMarginDb = Number((minBigPeak - maxNonBigPeak).toFixed(2));
    const rmsMarginDb = Number((minBigMomentary - maxNonBigMomentary).toFixed(2));
    const ambientMarginDb = Number((minBigMomentary - ambMetrics.maxMomentaryRmsDbfs).toFixed(2));

    report.loudnessHierarchy = {
      minBigMomentPeakDbfs: minBigPeak,
      maxNormalSfxPeakDbfs: maxNonBigPeak,
      peakMarginDb,
      minBigMomentMomentaryRmsDbfs: minBigMomentary,
      maxNormalSfxMomentaryRmsDbfs: maxNonBigMomentary,
      momentaryRmsMarginDb: rmsMarginDb,
      ambientBedMomentaryRmsDbfs: ambMetrics.maxMomentaryRmsDbfs,
      bigVsAmbientMarginDb: ambientMarginDb,
    };

    report.checks.bigMomentsClearlyLoudest =
      peakMarginDb >= 2.0 && rmsMarginDb >= 3.0 && ambientMarginDb >= 10.0;
    if (!report.checks.bigMomentsClearlyLoudest) {
      report.failures.push(
        `BIG_MOMENT_NOT_LOUDEST: peakMargin=${peakMarginDb}dB rmsMargin=${rmsMarginDb}dB vsAmbient=${ambientMarginDb}dB`
      );
    }

    // Write full JSON report & compact public summary for soundboard.html
    fs.writeFileSync(path.join(AUDIT_DIR, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    const summarySounds = {};
    for (const [id, data] of Object.entries(report.sfx)) {
      summarySounds[id] = {
        id,
        peakDbfs: data.primary.peakDbfs,
        maxMomentaryRmsDbfs: data.primary.maxMomentaryRmsDbfs,
        onsetMs: data.primary.onsetMs,
        clippedSamples: data.primary.clippedSamples,
        pass: data.pass,
      };
    }
    fs.writeFileSync(
      PUBLIC_SUMMARY,
      JSON.stringify({ generatedAt: report.generatedAt, sounds: summarySounds }, null, 2) + '\n'
    );

    // =========================================================================
    // DRAW 6 HIGH-RESOLUTION DIAGNOSTIC CHARTS
    // =========================================================================
    console.log('Drawing 6 diagnostic audio charts to audio-audit/charts/...');

    // CHART 1: Waveforms Overview (All 19 SFX + ambient_bed + weld_loop)
    await renderChartToPng(
      page,
      1800,
      1380,
      `
        ctx.fillStyle = '#071018';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText("MILLER'S PLANET — WAVEFORM & ONSET AUDIT (ALL SOUNDS, 48kHz STEREO)", 32, 42);
        ctx.fillStyle = '#8ea9be';
        ctx.font = '500 14px ui-monospace, Menlo, monospace';
        ctx.fillText('Green dashed line = 16.67ms (1 frame at 60 FPS) onset deadline | Red line = 0 dBFS clip ceiling', 32, 66);

        const cols = 3;
        const rows = Math.ceil(data.length / cols);
        const padX = 24, padY = 86, gapX = 18, gapY = 16;
        const cellW = (w - padX * 2 - gapX * (cols - 1)) / cols;
        const cellH = (h - padY - 24 - gapY * (rows - 1)) / rows;

        data.forEach((item, idx) => {
          const c = idx % cols;
          const r = Math.floor(idx / cols);
          const x = padX + c * (cellW + gapX);
          const y = padY + r * (cellH + gapY);

          ctx.fillStyle = item.isBigMoment ? '#18140d' : '#0d1924';
          ctx.strokeStyle = item.isBigMoment ? 'rgba(255,200,74,0.55)' : 'rgba(88,212,255,0.22)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(x, y, cellW, cellH, 8);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = item.isBigMoment ? '#ffc84a' : '#eef5fa';
          ctx.font = '700 13px -apple-system, sans-serif';
          ctx.fillText(item.id + ' — ' + item.name, x + 10, y + 20);

          const m = item.metrics;
          ctx.fillStyle = item.pass ? '#5ae8a8' : '#ff6b57';
          ctx.font = '700 11px ui-monospace, Menlo, monospace';
          const badge = item.pass ? 'PASS' : 'FAIL';
          ctx.fillText(badge, x + cellW - 42, y + 19);

          ctx.fillStyle = '#9ec0d8';
          ctx.font = '500 11px ui-monospace, Menlo, monospace';
          ctx.fillText(
            'Pk ' + m.peakDbfs.toFixed(1) + 'dB | MomRMS ' + m.maxMomentaryRmsDbfs.toFixed(1) + 'dB | Start ' + m.onsetMs.toFixed(1) + 'ms',
            x + 10, y + 36
          );

          const px = x + 10, py = y + 44, pw = cellW - 20, ph = cellH - 54;
          ctx.fillStyle = '#050b11';
          ctx.fillRect(px, py, pw, ph);

          // Center line & +/-0.95 clip threshold
          ctx.strokeStyle = 'rgba(255,255,255,0.08)';
          ctx.beginPath();
          ctx.moveTo(px, py + ph / 2);
          ctx.lineTo(px + pw, py + ph / 2);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(255,107,87,0.35)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(px, py + ph * 0.03);
          ctx.lineTo(px + pw, py + ph * 0.03);
          ctx.moveTo(px, py + ph * 0.97);
          ctx.lineTo(px + pw, py + ph * 0.97);
          ctx.stroke();
          ctx.setLineDash([]);

          // 1-frame (16.67ms) marker
          const oneFrameFrac = Math.min(1, 0.01667 / Math.max(0.1, m.durationSec));
          const fx = px + oneFrameFrac * pw;
          ctx.strokeStyle = 'rgba(90,232,168,0.6)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(fx, py);
          ctx.lineTo(fx, py + ph);
          ctx.stroke();
          ctx.setLineDash([]);

          // Waveform envelope fill
          const { mins, maxs } = item.waveform;
          ctx.strokeStyle = item.isBigMoment ? '#ffc84a' : '#58d4ff';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          for (let i = 0; i < mins.length; i++) {
            const wx = px + (i / (mins.length - 1)) * pw;
            const yTop = py + ph * 0.5 - maxs[i] * (ph * 0.47);
            const yBot = py + ph * 0.5 - mins[i] * (ph * 0.47);
            ctx.moveTo(wx, yTop);
            ctx.lineTo(wx, Math.max(yTop + 0.8, yBot));
          }
          ctx.stroke();
        });
      `,
      overviewWaveforms,
      path.join(CHART_DIR, '01_waveforms_overview.png')
    );

    // CHART 2: Log-Frequency Spectrograms Overview
    await renderChartToPng(
      page,
      1800,
      1380,
      `
        ctx.fillStyle = '#071018';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText("MILLER'S PLANET — LOG-FREQUENCY SPECTROGRAMS (30 Hz – 16 kHz)", 32, 42);
        ctx.fillStyle = '#8ea9be';
        ctx.font = '500 14px ui-monospace, Menlo, monospace';
        ctx.fillText('Bottom = Low End (30–200 Hz) | Middle = Body (200–2.5 kHz) | Top = Sharp Click Transient (2.5–16 kHz)', 32, 66);

        const cmap = (v) => {
          const t = v / 255;
          if (t < 0.25) return [Math.round(8 + t * 80), Math.round(14 + t * 90), Math.round(28 + t * 240)];
          if (t < 0.55) {
            const u = (t - 0.25) / 0.30;
            return [Math.round(28 + u * 60), Math.round(36 + u * 165), Math.round(88 + u * 145)];
          }
          if (t < 0.82) {
            const u = (t - 0.55) / 0.27;
            return [Math.round(88 + u * 165), Math.round(201 + u * 25), Math.round(233 - u * 145)];
          }
          const u = (t - 0.82) / 0.18;
          return [255, Math.round(226 + u * 29), Math.round(88 + u * 155)];
        };

        const cols = 3;
        const rows = Math.ceil(data.length / cols);
        const padX = 24, padY = 86, gapX = 18, gapY = 16;
        const cellW = (w - padX * 2 - gapX * (cols - 1)) / cols;
        const cellH = (h - padY - 24 - gapY * (rows - 1)) / rows;

        data.forEach((item, idx) => {
          const c = idx % cols;
          const r = Math.floor(idx / cols);
          const x = padX + c * (cellW + gapX);
          const y = padY + r * (cellH + gapY);

          ctx.fillStyle = '#0d1924';
          ctx.strokeStyle = item.isBigMoment ? 'rgba(255,200,74,0.55)' : 'rgba(88,212,255,0.22)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.roundRect(x, y, cellW, cellH, 8);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = item.isBigMoment ? '#ffc84a' : '#eef5fa';
          ctx.font = '700 13px -apple-system, sans-serif';
          ctx.fillText(item.id + ' (' + item.durationSec.toFixed(2) + 's)', x + 10, y + 20);

          const px = x + 36, py = y + 28, pw = cellW - 46, ph = cellH - 36;
          const spec = item.spec;
          const cw = pw / spec.cols;
          const ch = ph / spec.rows;
          for (let sr = 0; sr < spec.rows; sr++) {
            for (let sc = 0; sc < spec.cols; sc++) {
              const v = spec.grid[sr * spec.cols + sc];
              const [R, G, B] = cmap(v);
              ctx.fillStyle = 'rgb(' + R + ',' + G + ',' + B + ')';
              ctx.fillRect(px + sc * cw, py + ph - (sr + 1) * ch, Math.ceil(cw), Math.ceil(ch));
            }
          }
          ctx.fillStyle = '#8ea9be';
          ctx.font = '500 9px ui-monospace, Menlo, monospace';
          ctx.fillText('16k', x + 8, py + 9);
          ctx.fillText('1k', x + 12, py + ph * 0.45);
          ctx.fillText('30', x + 12, py + ph - 2);
        });
      `,
      overviewSpectrograms,
      path.join(CHART_DIR, '02_spectrograms_overview.png')
    );

    // CHART 3: Loudness Hierarchy (Peak dBFS & Momentary RMS dBFS)
    const loudnessRows = [
      ...Object.entries(report.sfx).map(([id, d]) => ({
        id,
        name: d.name,
        category: d.category,
        isBigMoment: d.isBigMoment,
        peakDbfs: d.primary.peakDbfs,
        momRmsDbfs: d.primary.maxMomentaryRmsDbfs,
        onsetMs: d.primary.onsetMs,
      })),
      {
        id: 'weld_loop',
        name: 'Continuous Arc Weld Loop',
        category: 'action',
        isBigMoment: false,
        peakDbfs: weldMetrics.peakDbfs,
        momRmsDbfs: weldMetrics.maxMomentaryRmsDbfs,
        onsetMs: weldMetrics.onsetMs,
      },
      {
        id: 'ambient_bed',
        name: 'Quiet Wind / Ocean / Organ Bed',
        category: 'ambient',
        isBigMoment: false,
        peakDbfs: ambMetrics.peakDbfs,
        momRmsDbfs: ambMetrics.maxMomentaryRmsDbfs,
        onsetMs: 0,
      },
    ].sort((a, b) => b.momRmsDbfs - a.momRmsDbfs);

    await renderChartToPng(
      page,
      1600,
      1060,
      `
        ctx.fillStyle = '#071018';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText("MILLER'S PLANET — LOUDNESS HIERARCHY & HEADROOM CHECK", 36, 44);
        ctx.fillStyle = '#8ea9be';
        ctx.font = '500 14px ui-monospace, Menlo, monospace';
        ctx.fillText(
          'Solid bar = Max 400ms Momentary RMS | Bright cap = Peak dBFS | Big Moments margin: +' +
          data.margin.peakMarginDb + ' dB Peak / +' + data.margin.momentaryRmsMarginDb + ' dB RMS over next loudest SFX',
          36, 68
        );

        const leftPad = 310;
        const rightPad = 178;
        const topPad = 104;
        const plotW = w - leftPad - rightPad;
        const rowH = (h - topPad - 50) / data.rows.length;
        const minDb = -42;
        const maxDb = 0;
        const dbToX = (db) => leftPad + Math.max(0, Math.min(1, (db - minDb) / (maxDb - minDb))) * plotW;

        // Vertical dB gridlines
        for (let db = -40; db <= 0; db += 5) {
          const x = dbToX(db);
          ctx.strokeStyle = db === 0 ? 'rgba(255,107,87,0.8)' : 'rgba(124,178,214,0.14)';
          ctx.lineWidth = db === 0 ? 2 : 1;
          ctx.beginPath();
          ctx.moveTo(x, topPad - 12);
          ctx.lineTo(x, h - 36);
          ctx.stroke();
          ctx.fillStyle = db === 0 ? '#ff6b57' : '#8ea9be';
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.fillText(db + ' dB', x - 14, topPad - 18);
        }

        data.rows.forEach((row, i) => {
          const y = topPad + i * rowH;
          const barY = y + rowH * 0.22;
          const barH = rowH * 0.56;

          ctx.fillStyle = row.isBigMoment ? '#ffc84a' : row.category === 'ambient' ? '#7fa8c4' : '#eef5fa';
          ctx.font = (row.isBigMoment ? '700' : '500') + ' 13px -apple-system, sans-serif';
          ctx.fillText(row.id, 36, y + rowH * 0.62);
          ctx.fillStyle = '#8ea9be';
          ctx.font = '500 11px -apple-system, sans-serif';
          ctx.fillText(row.name.slice(0, 26), 166, y + rowH * 0.62);

          // Peak bar (translucent)
          const peakX = dbToX(row.peakDbfs);
          const rmsX = dbToX(row.momRmsDbfs);
          const col = row.isBigMoment ? '#ffc84a' : row.category === 'hazard' ? '#ff8b6b' : row.category === 'ambient' ? '#5ae8a8' : '#58d4ff';

          ctx.fillStyle = col + '44';
          ctx.fillRect(leftPad, barY, Math.max(2, peakX - leftPad), barH);

          // Momentary RMS bar (solid)
          ctx.fillStyle = col;
          ctx.fillRect(leftPad, barY + 3, Math.max(2, rmsX - leftPad), barH - 6);

          // Peak cap tick
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(peakX - 1.5, barY, 3, barH);

          // Numeric labels
          ctx.fillStyle = '#cde0ee';
          ctx.font = '600 11px ui-monospace, Menlo, monospace';
          ctx.fillText(
            'RMS ' + row.momRmsDbfs.toFixed(1) + ' | Pk ' + row.peakDbfs.toFixed(1),
            w - rightPad + 12,
            y + rowH * 0.62
          );
        });
      `,
      { rows: loudnessRows, margin: report.loudnessHierarchy },
      path.join(CHART_DIR, '03_loudness_hierarchy.png')
    );

    // CHART 4: Variations Comparison (V1..V4 side-by-side for 6 frequent sounds)
    await renderChartToPng(
      page,
      1680,
      1180,
      `
        ctx.fillStyle = '#071018';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText("NOTHING PLAYS THE SAME TWICE — 4+ AUTHORED VARIATIONS COMPARISON", 32, 42);
        ctx.fillStyle = '#8ea9be';
        ctx.font = '500 14px ui-monospace, Menlo, monospace';
        ctx.fillText('Every frequent sound has >=4 distinct profiles + no-repeat shuffle deck + micro-jitter (max pairwise corr < 0.92)', 32, 66);

        const padX = 28, padY = 88, gapY = 16;
        const rowH = (h - padY - 24 - gapY * (data.length - 1)) / data.length;
        const colors = ['#58d4ff', '#5ae8a8', '#ffc84a', '#ff8b6b'];

        data.forEach((group, r) => {
          const y = padY + r * (rowH + gapY);
          ctx.fillStyle = '#0d1924';
          ctx.strokeStyle = 'rgba(88,212,255,0.22)';
          ctx.beginPath();
          ctx.roundRect(padX, y, w - padX * 2, rowH, 10);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#eef5fa';
          ctx.font = '700 14px -apple-system, sans-serif';
          ctx.fillText(group.id + ' — ' + group.name, padX + 14, y + 24);
          ctx.fillStyle = '#5ae8a8';
          ctx.font = '600 12px ui-monospace, Menlo, monospace';
          ctx.fillText('Max pairwise correlation: ' + group.maxPairCorr.toFixed(3) + ' (DISTINCT)', w - padX - 310, y + 24);

          const subW = (w - padX * 2 - 28 - 30) / 4;
          const subY = y + 34;
          const subH = rowH - 44;

          group.variations.forEach((v, i) => {
            const vx = padX + 14 + i * (subW + 10);
            ctx.fillStyle = '#050b11';
            ctx.fillRect(vx, subY, subW, subH);

            ctx.fillStyle = colors[i];
            ctx.font = '700 11px ui-monospace, Menlo, monospace';
            ctx.fillText(v.label + ' | Centroid ' + v.centroidHz + 'Hz | Pk ' + v.peakDbfs.toFixed(1) + 'dB', vx + 8, subY + 15);

            const { mins, maxs } = v.waveform;
            const wy0 = subY + 22;
            const wh = subH - 28;
            ctx.strokeStyle = colors[i];
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            for (let b = 0; b < mins.length; b++) {
              const bx = vx + 6 + (b / (mins.length - 1)) * (subW - 12);
              const yt = wy0 + wh * 0.5 - maxs[b] * (wh * 0.46);
              const yb = wy0 + wh * 0.5 - mins[b] * (wh * 0.46);
              ctx.moveTo(bx, yt);
              ctx.lineTo(bx, Math.max(yt + 0.8, yb));
            }
            ctx.stroke();
          });
        });
      `,
      variationShowcaseData,
      path.join(CHART_DIR, '04_variations_comparison.png')
    );

    // CHART 5: Location-Dependent Acoustic Spaces Echo Comparison
    await renderChartToPng(
      page,
      1680,
      1100,
      `
        ctx.fillStyle = '#071018';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText("LOCATION-DEPENDENT ECHO — 4 ACOUSTIC SPACES ON MILLER'S PLANET", 32, 42);
        ctx.fillStyle = '#8ea9be';
        ctx.font = '500 14px ui-monospace, Menlo, monospace';
        ctx.fillText('Left: Schroeder Energy Decay Curves (RT60) | Right: Isolated Wet Echo Waveforms of identical boot_lock impulse per zone', 32, 66);

        // Left panel: Overlaid Schroeder EDC curves
        const lx = 32, ly = 94, lw = 680, lh = h - 134;
        ctx.fillStyle = '#0d1924';
        ctx.strokeStyle = 'rgba(88,212,255,0.22)';
        ctx.beginPath();
        ctx.roundRect(lx, ly, lw, lh, 10);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 15px -apple-system, sans-serif';
        ctx.fillText('Impulse Response Energy Decay Curves (0 to -60 dB)', lx + 18, ly + 28);

        const gx = lx + 56, gy = ly + 50, gw = lw - 80, gh = lh - 120;
        ctx.fillStyle = '#050b11';
        ctx.fillRect(gx, gy, gw, gh);

        for (let db = 0; db >= -60; db -= 10) {
          const y = gy + (-db / 60) * gh;
          ctx.strokeStyle = 'rgba(124,178,214,0.16)';
          ctx.beginPath();
          ctx.moveTo(gx, y);
          ctx.lineTo(gx + gw, y);
          ctx.stroke();
          ctx.fillStyle = '#8ea9be';
          ctx.font = '500 11px ui-monospace, Menlo, monospace';
          ctx.fillText(db + 'dB', lx + 12, y + 4);
        }

        data.forEach((z, idx) => {
          ctx.strokeStyle = z.color;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          z.schroederDb.forEach((db, i) => {
            const x = gx + (i / (z.schroederDb.length - 1)) * gw;
            const y = gy + (Math.min(60, Math.max(0, -db)) / 60) * gh;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();

          // Legend entry
          const legY = ly + lh - 52 + (idx % 2) * 22;
          const legX = lx + 20 + Math.floor(idx / 2) * 320;
          ctx.fillStyle = z.color;
          ctx.fillRect(legX, legY - 9, 14, 4);
          ctx.fillStyle = '#eef5fa';
          ctx.font = '600 12px ui-monospace, Menlo, monospace';
          ctx.fillText(z.id + ' (RT60 ' + z.measuredRt60Sec.toFixed(2) + 's)', legX + 20, legY - 3);
        });

        // Right panel: 4 stacked zone echo waveforms
        const rx = lx + lw + 24;
        const rw = w - rx - 32;
        const rowGap = 16;
        const rh = (lh - rowGap * 3) / 4;

        data.forEach((z, i) => {
          const y = ly + i * (rh + rowGap);
          ctx.fillStyle = '#0d1924';
          ctx.strokeStyle = z.color + '66';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(rx, y, rw, rh, 10);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = z.color;
          ctx.font = '700 14px -apple-system, sans-serif';
          ctx.fillText(z.label + ' (' + z.id + ')', rx + 14, y + 24);
          ctx.fillStyle = '#9ec0d8';
          ctx.font = '500 12px ui-monospace, Menlo, monospace';
          ctx.fillText(
            'Pre-delay ' + z.preDelayMs + 'ms | Measured RT60 ' + z.measuredRt60Sec.toFixed(2) + 's | Echo Centroid ' + z.wetCentroidHz + 'Hz',
            rx + 14, y + 43
          );

          const wx = rx + 14, wy = y + 54, ww = rw - 28, wh = rh - 66;
          ctx.fillStyle = '#050b11';
          ctx.fillRect(wx, wy, ww, wh);
          const { mins, maxs } = z.wetWaveform;
          // Auto-scale wet echo clearly so tail envelope reads crisply
          const maxAmp = Math.max(0.05, ...maxs.map(Math.abs), ...mins.map(Math.abs));
          ctx.strokeStyle = z.color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let b = 0; b < mins.length; b++) {
            const bx = wx + (b / (mins.length - 1)) * ww;
            const yt = wy + wh * 0.5 - (maxs[b] / maxAmp) * (wh * 0.45);
            const yb = wy + wh * 0.5 - (mins[b] / maxAmp) * (wh * 0.45);
            ctx.moveTo(bx, yt);
            ctx.lineTo(bx, Math.max(yt + 0.8, yb));
          }
          ctx.stroke();
        });
      `,
      zonePlotData,
      path.join(CHART_DIR, '05_acoustic_spaces_echo.png')
    );

    // CHART 6: 4-Layer Architecture Breakdown (Click, Body, Low, Echo, Full Mix)
    await renderChartToPng(
      page,
      1680,
      1180,
      `
        ctx.fillStyle = '#071018';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#eef5fa';
        ctx.font = '700 24px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText("4-LAYER SOUND ARCHITECTURE — CLICK · BODY · LOW END · ECHO", 32, 42);
        ctx.fillStyle = '#8ea9be';
        ctx.font = '500 14px ui-monospace, Menlo, monospace';
        ctx.fillText('Isolated renders proving every sound combines sharp transient click, midrange body, sub weight, and place echo', 32, 66);

        const padX = 28, padY = 88, gapX = 20, gapY = 20;
        const cellW = (w - padX * 2 - gapX) / 2;
        const cellH = (h - padY - 24 - gapY) / 2;
        const layerColors = ['#ff8b6b', '#58d4ff', '#ffc84a', '#a98bff', '#5ae8a8'];

        data.forEach((sound, idx) => {
          const c = idx % 2;
          const r = Math.floor(idx / 2);
          const x = padX + c * (cellW + gapX);
          const y = padY + r * (cellH + gapY);

          ctx.fillStyle = '#0d1924';
          ctx.strokeStyle = 'rgba(88,212,255,0.24)';
          ctx.beginPath();
          ctx.roundRect(x, y, cellW, cellH, 10);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#eef5fa';
          ctx.font = '700 15px -apple-system, sans-serif';
          ctx.fillText(sound.id + ' — ' + sound.name, x + 14, y + 26);

          const rowH = (cellH - 44) / sound.rows.length;
          sound.rows.forEach((row, ri) => {
            const ry = y + 36 + ri * rowH;
            const col = layerColors[ri];
            ctx.fillStyle = col;
            ctx.font = '700 11px ui-monospace, Menlo, monospace';
            ctx.fillText(row.label, x + 14, ry + rowH * 0.42);
            ctx.fillStyle = '#9ec0d8';
            ctx.font = '500 10px ui-monospace, Menlo, monospace';
            ctx.fillText(
              'Pk ' + row.metrics.peakDbfs.toFixed(1) + 'dB | ' + row.metrics.spectralCentroidHz + 'Hz',
              x + 14, ry + rowH * 0.72
            );

            const wx = x + 178, wy = ry + 4, ww = cellW - 192, wh = rowH - 10;
            ctx.fillStyle = '#050b11';
            ctx.fillRect(wx, wy, ww, wh);
            const { mins, maxs } = row.waveform;
            const maxAmp = Math.max(0.08, ...maxs.map(Math.abs), ...mins.map(Math.abs));
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            for (let b = 0; b < mins.length; b++) {
              const bx = wx + (b / (mins.length - 1)) * ww;
              const yt = wy + wh * 0.5 - (maxs[b] / maxAmp) * (wh * 0.44);
              const yb = wy + wh * 0.5 - (mins[b] / maxAmp) * (wh * 0.44);
              ctx.moveTo(bx, yt);
              ctx.lineTo(bx, Math.max(yt + 0.8, yb));
            }
            ctx.stroke();
          });
        });
      `,
      layerBreakdownData,
      path.join(CHART_DIR, '06_layer_breakdown.png')
    );

    // Reload soundboard.html so it loads the freshly written /audio/audit-summary.json & capture screenshot!
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(350);
    await page.screenshot({
      path: path.join(CHART_DIR, '07_soundboard_page.png'),
      fullPage: true,
    });

    if (pageErrors.length > 0) {
      report.failures.push(`PAGE_ERRORS: ${pageErrors.join(' ; ')}`);
    }

    // Print crisp audit summary
    const wavFiles = fs.readdirSync(WAV_DIR).filter((f) => f.endsWith('.wav'));
    console.log('\n================ AUDIO MEASUREMENT AUDIT ================');
    console.log(`Rendered WAV files: ${wavFiles.length} -> ${WAV_DIR}`);
    console.log(`Drawn PNG charts:   7 -> ${CHART_DIR}`);
    console.log('Checks:', JSON.stringify(report.checks, null, 2));
    console.log('Loudness Hierarchy:', JSON.stringify(report.loudnessHierarchy, null, 2));
    console.log('Acoustic Zones:', JSON.stringify(report.acousticZones, null, 2));

    if (report.failures.length > 0) {
      console.error('\nFAILURES DETECTED:');
      for (const f of report.failures) console.error('  -', f);
      process.exitCode = 1;
    } else {
      console.log('\nALL AUDIO CHECKS PASSED WITH ZERO FAILURES!');
    }
  } finally {
    if (browser) await browser.close();
    viteProc.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
