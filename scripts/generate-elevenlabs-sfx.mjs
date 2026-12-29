#!/usr/bin/env node
/**
 * Optional ElevenLabs SFX & Voice Layer Generator for Miller's Planet — Tidal Escape.
 *
 * If ELEVENLABS_API_KEY is set, calls ElevenLabs Sound Effects API (/v1/sound-generation)
 * to generate organic hard-to-synthesize layers (heavy tidal impacts, rocket ignition roar,
 * heavy module water splashdowns, and ominous precursor bore warnings), saves them under
 * public/audio/elevenlabs/, and updates public/audio/manifest.json so AudioEngine mixes them
 * cleanly into the body layer alongside the procedural click, low-end, and spatial echo layers.
 *
 * If ELEVENLABS_API_KEY is NOT set, leaves the game in pure WebAudio mode cleanly.
 */
import fs from 'node:fs';
import path from 'node:path';

const API_KEY = process.env.ELEVENLABS_API_KEY?.trim();
const OUT_DIR = path.resolve(process.cwd(), 'public', 'audio', 'elevenlabs');
const MANIFEST_PATH = path.resolve(process.cwd(), 'public', 'audio', 'manifest.json');

const ELEVENLABS_TARGETS = [
  {
    id: 'launch_ignition',
    durationSeconds: 5.5,
    mix: 0.42,
    prompt:
      'Massive spacecraft aerospike rocket engines igniting from shallow ocean water, explosive pyro crack into thunderous supersonic combustion roar and boiling steam blast, cinematic IMAX sound design',
  },
  {
    id: 'wave_wipeout',
    durationSeconds: 5.0,
    mix: 0.46,
    prompt:
      'Colossal 500 meter mega-tsunami wall of ocean water crashing violently over a metal spacecraft hull, deafening water avalanche, groaning buckling titanium, cinematic disaster impact',
  },
  {
    id: 'surge_impact_hit',
    durationSeconds: 2.2,
    mix: 0.42,
    prompt:
      'Heavy rolling tidal wave slamming directly into an astronaut in shallow ocean water, violent splash impact and deep rushing undertow roar',
  },
  {
    id: 'surge_impact_braced',
    durationSeconds: 2.0,
    mix: 0.36,
    prompt:
      'Fast surging shallow ocean bore wave crashing against a braced metal spacesuit and deflecting with heavy spray and rushing whitewater',
  },
  {
    id: 'module_land',
    durationSeconds: 1.5,
    mix: 0.4,
    prompt:
      'Heavy metal aerospace equipment case splashing down hard into knee-deep rocky ocean water, loud wet impact and splash droplets',
  },
  {
    id: 'surge_warn',
    durationSeconds: 2.2,
    mix: 0.35,
    prompt:
      'Deep cinematic sci-fi hull warning horn echoing over open water with distant low ocean tidal rumble',
  },
];

async function generateSound(target) {
  const res = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
    method: 'POST',
    headers: {
      'xi-api-key': API_KEY,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text: target.prompt,
      duration_seconds: target.durationSeconds,
      prompt_influence: 0.45,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`ElevenLabs HTTP ${res.status} for ${target.id}: ${errText.slice(0, 200)}`);
  }

  const buf = Buffer.from(await res.arrayBuffer());
  const filePath = path.join(OUT_DIR, `${target.id}.mp3`);
  fs.writeFileSync(filePath, buf);
  return `/audio/elevenlabs/${target.id}.mp3`;
}

async function main() {
  if (!API_KEY) {
    console.log(
      'ELEVENLABS_API_KEY is not set — skipping ElevenLabs generation. Pure WebAudio synthesis is active.'
    );
    fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
    fs.writeFileSync(
      MANIFEST_PATH,
      JSON.stringify({ provider: 'webaudio', samples: {} }, null, 2) + '\n'
    );
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const samples = {};

  for (const target of ELEVENLABS_TARGETS) {
    console.log(`Generating ElevenLabs layer for ${target.id}...`);
    const url = await generateSound(target);
    samples[target.id] = { url, mix: target.mix };
    console.log(`  saved -> ${url}`);
  }

  fs.writeFileSync(
    MANIFEST_PATH,
    JSON.stringify({ provider: 'elevenlabs+webaudio', samples }, null, 2) + '\n'
  );
  console.log(`Updated ${MANIFEST_PATH} with ${Object.keys(samples).length} ElevenLabs layers.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
