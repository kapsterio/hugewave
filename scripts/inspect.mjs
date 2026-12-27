import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const modeIdx = args.indexOf('--mode');
const mode = modeIdx >= 0 ? args[modeIdx + 1] : 'preview';

const RES =
  mode === 'final'
    ? { width: 1920, height: 1080 }
    : mode === 'critique'
      ? { width: 1440, height: 810 }
      : { width: 1280, height: 720 };

const OUT_DIR = path.resolve(process.cwd(), '.inspect', mode);
fs.mkdirSync(OUT_DIR, { recursive: true });

const URL = process.env.INSPECT_URL || 'http://127.0.0.1:5173/';
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=metal',
      '--enable-webgl',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--no-sandbox',
    ],
  });

  const context = await browser.newContext({ viewport: RES, deviceScaleFactor: 1 });
  const page = await context.newPage();

  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__), { timeout: 20000 });
  await waitFrames(page, 18);

  const shot = async (name, frames = 5) => {
    await waitFrames(page, frames);
    const p = path.join(OUT_DIR, name);
    await page.screenshot({ path: p, timeout: 15000 });
    console.log(`captured ${name}`);
  };

  // 1. Title screen hero view
  await shot('01_title.png', 10);

  // 2. Active gameplay wide shot (with HUD)
  await page.evaluate(() => {
    window.__GAME_DEBUG__.startGame();
    window.__GAME_DEBUG__.clearCameraOverride();
    window.__GAME_DEBUG__.setTimeRemaining(235);
    window.__GAME_DEBUG__.teleportPlayer(-3.5, 16.5, Math.PI);
  });
  await shot('02_gameplay_wide.png', 10);

  // Benchmark live FPS over 60 frames
  const metrics = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0;
        const t0 = performance.now();
        const step = () => {
          frames++;
          if (frames >= 60) {
            const dt = (performance.now() - t0) / 1000;
            const m = window.__GAME_DEBUG__.getMetrics();
            resolve({ ...m, measuredFps: Number((frames / dt).toFixed(1)) });
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      })
  );
  console.log('BENCHMARK:', JSON.stringify(metrics));

  // Hide HUD for clean cinematic visual close-up inspection
  await page.evaluate(() => window.__GAME_DEBUG__.setHudVisible(false));

  // 3. Ranger front / cockpit / heat tiles / landing struts close-up
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setTimeRemaining(210);
    window.__GAME_DEBUG__.setCameraOverride([8.5, 2.3, 14.5], [0.5, 1.3, 1.5]);
  });
  await shot('03_ranger_front_closeup.png', 6);

  // 4. Ranger rear aerospikes / open airlock ramp / sparking damaged bays
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setCameraOverride([-8.2, 2.5, -16.5], [-0.8, 1.4, -7.2]);
  });
  await shot('04_ranger_rear_bays_closeup.png', 6);

  // 5. Astronaut front close-up (explicitly 3P so FP yaw sync doesn't spin astronaut away!)
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setFirstPerson(false);
    window.__GAME_DEBUG__.setPlayerState({ x: -12, z: 18, yaw: 0.25, carryPart: null, repairing: false, wadingSpeed: 0 });
    window.__GAME_DEBUG__.setCameraOverride([-11.2, 1.42, 20.6], [-12.0, 1.02, 18.0]);
  });
  await shot('05_astronaut_front_closeup.png', 6);

  // 6. Astronaut back close-up (PLSS backpack, radiator fins, antenna, water wakes)
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setFirstPerson(false);
    window.__GAME_DEBUG__.setPlayerState({ x: -12, z: 18, yaw: Math.PI - 0.2, carryPart: null, repairing: false, wadingSpeed: 4.5 });
    window.__GAME_DEBUG__.setCameraOverride([-11.1, 1.35, 20.8], [-12.0, 0.92, 18.0]);
  });
  await shot('06_astronaut_back_closeup.png', 6);

  // 7. Wave at 240s — distant mountain range silhouette
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setPlayerState({ x: -4.5, z: 15.5, yaw: Math.PI, wadingSpeed: 0 });
    window.__GAME_DEBUG__.setTimeRemaining(240);
    window.__GAME_DEBUG__.setCameraOverride([14, 3.1, 28], [-2, 18, -2200]);
  });
  await shot('07_wave_distant_mountain.png', 6);

  // 8. Wave at 60s — looming dark wall, tidal draw-down, mist
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setTimeRemaining(60);
    window.__GAME_DEBUG__.setCameraOverride([16, 3.2, 28], [-1, 28, -500]);
  });
  await shot('08_wave_mid_looming.png', 6);

  // 9. Wave at 12s — close overhanging breaking crest & dark abyssal liquid face
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setTimeRemaining(12);
    window.__GAME_DEBUG__.setCameraOverride([28, 12, 390], [0, 145, -120]);
  });
  await shot('09_wave_close_crest.png', 6);

  // 10. Shallow water optics, seabed, ripples, and salvage part (igniter) close-up
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setTimeRemaining(200);
    window.__GAME_DEBUG__.setCameraOverride([-19.2, 1.15, 28.6], [-22.0, 0.25, 26.0]);
  });
  await shot('10_water_and_salvage_closeup.png', 6);

  // 11. Active arc-welding repair close-up right at lowered open mid-hull bay (clear sightline, HDR sparks + arc flash!)
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setTimeRemaining(170);
    window.__GAME_DEBUG__.setPlayerState({ x: 4.78, z: -2.35, yaw: -Math.PI * 0.56, carryPart: 'coolant', repairing: true });
    window.__GAME_DEBUG__.setCameraOverride([8.4, 1.78, 0.95], [3.5, 1.15, -2.5]);
  });
  await shot('11_repair_welding.png', 5);

  // 12. Launch & ignition sequence against towering wave!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setTimeRemaining(18);
    window.__GAME_DEBUG__.setLaunchTime(2.6);
    window.__GAME_DEBUG__.clearCameraOverride();
  });
  await shot('12_launch_ignition.png', 5);

  // 13. Wipeout moment
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setHudVisible(true);
    window.__GAME_DEBUG__.triggerWipeout();
    window.__GAME_DEBUG__.clearCameraOverride();
  });
  await shot('13_wipeout.png', 6);

  // 14. 4 adjacent motion frames from TRUE 3/4 FRONT-SIDE angle (both contralateral arms & legs read unmistakably!)
  await page.evaluate(() => {
    window.__GAME_DEBUG__.resetGame();
    window.__GAME_DEBUG__.startGame();
    window.__GAME_DEBUG__.setHudVisible(false);
    window.__GAME_DEBUG__.setFirstPerson(false);
    window.__GAME_DEBUG__.setTimeRemaining(180);
    window.__GAME_DEBUG__.teleportPlayer(-12.5, 22.0, Math.PI);
  });
  await waitFrames(page, 4);
  await page.keyboard.down('KeyW');
  await page.keyboard.down('ShiftLeft');
  const gaitSamples = [];
  for (let i = 1; i <= 4; i++) {
    await page.waitForTimeout(160);
    const sample = await page.evaluate(() => {
      const p = window.__GAME_DEBUG__.getPlayerPos();
      window.__GAME_DEBUG__.setCameraOverride([p.x + 2.8, 1.38, p.z - 2.6], [p.x, 0.85, p.z]);
      return window.__GAME_DEBUG__.getGaitTelemetry();
    });
    gaitSamples.push(sample);
    await shot(`14_motion_frame_0${i}.png`, 2);
  }
  // Sample extra telemetry ticks across ~1.2s of continuous running to verify strict contralateral swing!
  for (let k = 0; k < 10; k++) {
    await page.waitForTimeout(90);
    gaitSamples.push(await page.evaluate(() => window.__GAME_DEBUG__.getGaitTelemetry()));
  }
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.up('KeyW');

  let contraCount = 0;
  let validCount = 0;
  for (const s of gaitSamples) {
    const legDiff = s.leftFootFwd - s.rightFootFwd;
    const armDiff = s.rightHandFwd - s.leftHandFwd;
    if (Math.abs(legDiff) > 0.08) {
      validCount++;
      if (legDiff * armDiff > 0) contraCount++;
    }
  }
  const contraScore = validCount > 0 ? contraCount / validCount : 0;
  console.log('GAIT_CHECK:', JSON.stringify({ validSamples: validCount, contraSamples: contraCount, contraScore: Number(contraScore.toFixed(2)), samples: gaitSamples.slice(0, 4) }));

  // 15. Extreme close-up of submerged astronaut boots & real depth-based underwater refraction + meniscus foam
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setHudVisible(false);
    window.__GAME_DEBUG__.setFirstPerson(false);
    window.__GAME_DEBUG__.setTimeRemaining(180);
    window.__GAME_DEBUG__.setPlayerState({ x: -12, z: 18, yaw: 0.3, carryPart: null, repairing: false, wadingSpeed: 0 });
    window.__GAME_DEBUG__.setCameraOverride([-11.1, 0.72, 19.65], [-12.0, -0.15, 18.0]);
  });
  await shot('15_boots_underwater_refraction.png', 6);

  // 16. Extreme close-up of clear-glass helmet visor showing sky reflection & sculpted suit shoulders
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setPlayerState({ x: -12, z: 18, yaw: 0.25, carryPart: null, repairing: false, wadingSpeed: 0 });
    window.__GAME_DEBUG__.setCameraOverride([-11.72, 1.52, 19.02], [-12.0, 1.46, 18.0]);
  });
  await shot('16_helmet_face_closeup.png', 6);

  // 17. HERO First-Person EVA hands close-up (idle/wading, wrist telemetry chrono, silicone pads, knuckle pleats, visor droplets!)
  await page.evaluate(() => {
    window.__GAME_DEBUG__.resetGame();
    window.__GAME_DEBUG__.startGame();
    window.__GAME_DEBUG__.setHudVisible(false);
    window.__GAME_DEBUG__.setFirstPerson(true);
    window.__GAME_DEBUG__.setTimeRemaining(150);
    window.__GAME_DEBUG__.setPlayerState({ x: -4.5, z: 16.5, yaw: Math.PI, carryPart: null, repairing: false, wadingSpeed: 4.5 });
    window.__GAME_DEBUG__.clearCameraOverride();
  });
  await shot('17_fp_hands_idle_wading.png', 8);

  // 18. First-Person hands carrying salvage module!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setPlayerState({ carryPart: 'igniter', repairing: false, wadingSpeed: 3.5 });
  });
  await shot('18_fp_hands_carrying.png', 6);

  // 19. First-Person hands holding ergonomic arc welder plasma torch + sparks!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setPlayerState({ x: 4.78, z: -2.35, yaw: -Math.PI * 0.56, carryPart: 'coolant', repairing: true });
  });
  await shot('19_fp_hands_welding.png', 6);

  // 20. First-Person looking DOWN at wading spacesuit legs & 3D tearing liquid splash crowns!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setPlayerState({ x: -6.5, z: 19.0, yaw: Math.PI, carryPart: null, repairing: false, wadingSpeed: 0 });
    window.__GAME_DEBUG__.clearCameraOverride();
  });
  await page.mouse.move(960, 540);
  await page.mouse.down();
  await page.mouse.move(960, 770, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(360);
  await shot('20_fp_looking_down_splash.png', 3);
  await page.keyboard.up('KeyW');

  // 21. NEW GAMEPLAY: Hydro-Sonar 3D expanding cyan acoustic ring + Earth Time Lost HUD!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.resetGame();
    window.__GAME_DEBUG__.startGame();
    window.__GAME_DEBUG__.setHudVisible(true);
    window.__GAME_DEBUG__.setFirstPerson(true);
    window.__GAME_DEBUG__.setTimeRemaining(215);
    window.__GAME_DEBUG__.teleportPlayer(-3.5, 17.5, Math.PI);
    window.__GAME_DEBUG__.clearCameraOverride();
    window.__GAME_DEBUG__.triggerSonar();
  });
  await waitFrames(page, 18);
  const sonarMetrics = await page.evaluate(() => window.__GAME_DEBUG__.getMetrics());
  await shot('21_gameplay_sonar_ping.png', 2);

  // 22. NEW GAMEPLAY: Precursor Tidal Surge Bore Wave + Mag-Lock Brace FP Stance & Safe Banner!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.setPlayerState({ x: -16.0, z: 22.0, yaw: Math.PI, carryPart: null, repairing: false, bracing: true });
    window.__GAME_DEBUG__.triggerPrecursorSurge();
  });
  await waitFrames(page, 4);
  const surgeMetrics = await page.evaluate(() => window.__GAME_DEBUG__.getMetrics());
  await shot('22_gameplay_surge_brace.png', 2);

  // 23. NEW GAMEPLAY: Skill-Based Active Plasma Arc-Welding Sweet-Spot Minigame + Strike!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.resetGame();
    window.__GAME_DEBUG__.startGame();
    window.__GAME_DEBUG__.setHudVisible(true);
    window.__GAME_DEBUG__.setFirstPerson(true);
    window.__GAME_DEBUG__.setTimeRemaining(175);
    window.__GAME_DEBUG__.setPlayerState({ x: 4.78, z: -2.35, yaw: -Math.PI * 0.56, carryPart: 'coolant', repairing: false, bracing: false });
    window.__GAME_DEBUG__.clearCameraOverride();
  });
  await waitFrames(page, 4);
  await page.keyboard.down('KeyE');
  await waitFrames(page, 14);
  await shot('23_gameplay_weld_minigame.png', 2);
  const weldStrikeHit = await page.evaluate(() => window.__GAME_DEBUG__.triggerWeldStrike());
  await waitFrames(page, 8);
  const afterStrikeMetrics = await page.evaluate(() => window.__GAME_DEBUG__.getMetrics());
  await page.keyboard.up('KeyE');

  console.log('GAMEPLAY_CHECK:', JSON.stringify({
    sonarActive: sonarMetrics.sonarActive,
    surgeActive: surgeMetrics.surgeActive,
    bracing: surgeMetrics.bracing,
    weldStrikeHit,
    perfectWelds: afterStrikeMetrics.perfectWelds,
    earthYearsLost: afterStrikeMetrics.earthYearsLost,
  }));

  // Real-input automated gameplay smoke test: pick up nearest part -> carry -> weld to Ranger -> verify 0 -> 1!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.resetGame();
    window.__GAME_DEBUG__.startGame();
  });
  const part = await page.evaluate(() => window.__GAME_DEBUG__.getNearestPartPos());
  await page.evaluate((p) => {
    // Teleport 1.5m from part then walk via real KeyW/E input
    window.__GAME_DEBUG__.teleportPlayer(p.x, p.z + 2.2, Math.PI);
  }, part);
  await waitFrames(page, 4);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(380);
  await page.keyboard.up('KeyW');
  await page.keyboard.press('KeyE');
  await waitFrames(page, 4);
  const afterPickup = await page.evaluate(() => window.__GAME_DEBUG__.getMetrics());

  // Walk next to Ranger and hold E to weld!
  await page.evaluate(() => {
    window.__GAME_DEBUG__.teleportPlayer(-4.9, -4.6, Math.PI / 2);
  });
  await waitFrames(page, 4);
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(2900);
  await page.keyboard.up('KeyE');
  await waitFrames(page, 5);
  const afterInstall = await page.evaluate(() => window.__GAME_DEBUG__.getMetrics());

  console.log('SMOKE_TEST_PICKUP:', JSON.stringify({ part: part?.id, carried: afterPickup.carriedPartId }));
  console.log('SMOKE_TEST_INSTALL:', JSON.stringify({ installedCount: afterInstall.installedCount, carried: afterInstall.carriedPartId }));

  await browser.close();

  if (errors.length > 0) {
    console.error('BROWSER_ERRORS:', errors);
    process.exit(1);
  }
  if (afterInstall.installedCount < 1) {
    console.error('SMOKE_TEST_FAILED: Expected installedCount >= 1 after welding');
    process.exit(2);
  }
  if (contraScore < 0.7) {
    console.error('GAIT_CHECK_FAILED: Expected contralateral gait score >= 0.7, got', contraScore);
    process.exit(3);
  }
  if (!sonarMetrics.sonarActive || !surgeMetrics.surgeActive || !weldStrikeHit || afterStrikeMetrics.perfectWelds < 1) {
    console.error('GAMEPLAY_CHECK_FAILED:', { sonarMetrics, surgeMetrics, weldStrikeHit, afterStrikeMetrics });
    process.exit(4);
  }
  console.log('ALL CHECKS PASSED cleanly!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
