import { CombatEngine } from './engine';
import {
  ARENA_HEIGHT,
  ARENA_MAX_X,
  ARENA_MAX_Z,
  ARENA_MIN_X,
  ARENA_MIN_Z,
  ARENA_WIDTH,
  BUFF_SPECS,
  FIGHTER_ROSTER,
  MAX_CAMERA_Y,
  STAGE_LIST,
  STAGE_MAP,
  WEAPON_SPECS,
  WORLD_WIDTH,
} from './roster';
import {
  ArenaItem,
  BuffDrop,
  FighterEntity,
  Projectile,
  StageId,
  StageStructure,
  WeaponType,
} from './types';

interface StageImageCache {
  img: HTMLImageElement;
  loaded: boolean;
  failed: boolean;
}

export class CombatRenderer {
  private stageImages = new Map<StageId, StageImageCache>();
  private ambientEmbers: Array<{ x: number; y: number; vx: number; vy: number; r: number; a: number }> = [];
  private skyClouds: Array<{ x: number; y: number; w: number; h: number; speed: number; alpha: number }> = [];

  constructor() {
    for (const stage of STAGE_LIST) {
      const img = new Image();
      const entry: StageImageCache = { img, loaded: false, failed: false };
      img.onload = () => {
        entry.loaded = true;
      };
      img.onerror = () => {
        entry.failed = true;
      };
      img.src = stage.imageUrl;
      this.stageImages.set(stage.id, entry);
    }

    for (let i = 0; i < 32; i++) {
      this.ambientEmbers.push({
        x: Math.random() * ARENA_WIDTH,
        y: Math.random() * ARENA_HEIGHT,
        vx: -10 + Math.random() * 20,
        vy: -14 - Math.random() * 22,
        r: 1.5 + Math.random() * 2.5,
        a: 0.25 + Math.random() * 0.45,
      });
    }

    for (let i = 0; i < 14; i++) {
      this.skyClouds.push({
        x: Math.random() * (ARENA_WIDTH + 320) - 160,
        y: -260 + Math.random() * 640,
        w: 150 + Math.random() * 190,
        h: 26 + Math.random() * 28,
        speed: 8 + Math.random() * 14,
        alpha: 0.14 + Math.random() * 0.2,
      });
    }
  }

  public render(ctx: CanvasRenderingContext2D, engine: CombatEngine, dt: number): void {
    ctx.save();
    ctx.clearRect(0, 0, ARENA_WIDTH, ARENA_HEIGHT);

    // Apply decaying directional camera shake + subtle zoom punch during Xianxia spell time-freeze!
    if (engine.spellScreenFx && engine.hitstopTimer > 0) {
      const punch = 1 + Math.min(0.036, engine.spellScreenFx.intensity * 0.028);
      ctx.translate(ARENA_WIDTH * 0.5 + engine.shakeX, ARENA_HEIGHT * 0.5 + engine.shakeY);
      ctx.scale(punch, punch);
      ctx.translate(-ARENA_WIDTH * 0.5, -ARENA_HEIGHT * 0.5);
    } else {
      ctx.translate(engine.shakeX, engine.shakeY);
    }

    // 1. Parallax Xianxia Sky Dome & Distant Mountains (Scrolls horizontally & vertically into Nine Heavens!)
    this.drawStageBackdrop(ctx, engine.stageId, engine.cameraX, engine.cameraY, dt);

    // 2. Enter 2880px x 900px World-Space Camera Transform (Horizontal + Sky Altitude)
    ctx.save();
    ctx.translate(-engine.cameraX, engine.cameraY);

    // 3. Scrolling 2.5D Xianxia Courtyard / Daoist Arena Floor & Spirit Pillars
    this.drawScrollingGround(ctx, engine.stageId);

    // 4. Collect all Z-sorted renderables (2.5D Structures, Fighters, Items, Projectiles)
    // Structures sort by zMin (tie-breaking by height ascending) and always render before
    // entities with equal/greater z so fighters standing ON TOP of a stage render in front of it.
    type RenderItem =
      | { kind: 'structure'; z: number; order: 0; sub: number; data: StageStructure }
      | { kind: 'fighter'; z: number; order: 1; sub: number; data: FighterEntity }
      | { kind: 'item'; z: number; order: 1; sub: number; data: ArenaItem }
      | { kind: 'buff'; z: number; order: 1; sub: number; data: BuffDrop }
      | { kind: 'projectile'; z: number; order: 1; sub: number; data: Projectile };

    const stageSpec = STAGE_MAP[engine.stageId];
    const queue: RenderItem[] = [];

    for (const s of stageSpec.structures) {
      queue.push({ kind: 'structure', z: s.zMin, order: 0, sub: s.height, data: s });
    }
    for (const f of engine.fighters) {
      queue.push({ kind: 'fighter', z: f.z, order: 1, sub: 0, data: f });
    }
    for (const it of engine.items) {
      queue.push({ kind: 'item', z: it.z, order: 1, sub: 0, data: it });
    }
    for (const b of engine.buffDrops) {
      queue.push({ kind: 'buff', z: b.z, order: 1, sub: 0, data: b });
    }
    for (const p of engine.projectiles) {
      queue.push({ kind: 'projectile', z: p.z, order: 1, sub: 0, data: p });
    }

    queue.sort((a, b) => {
      if (a.z !== b.z) return a.z - b.z;
      if (a.order !== b.order) return a.order - b.order;
      return a.sub - b.sub;
    });

    const nowSec = performance.now() * 0.001;
    const stageBuffReady = engine.stageBuffCooldown <= 0;
    const p1LockedUid = engine.fighters.find((f) => f.team === 0)?.lockedTargetUid ?? null;

    // Draw Z-sorted structures + entity shadows + entity bodies
    // Drawing shadows right before each entity ensures shadows project cleanly onto elevated stage decks!
    for (const entry of queue) {
      if (entry.kind === 'structure') {
        // Cull structures completely outside viewport
        const s = entry.data;
        if (s.x + s.width + (s.rampRight ?? 0) < engine.cameraX - 120) continue;
        if (s.x - (s.rampLeft ?? 0) > engine.cameraX + ARENA_WIDTH + 120) continue;
        this.drawStructure(
          ctx,
          s,
          engine.stageId,
          nowSec,
          stageBuffReady,
          engine.structureStates.get(s.id)
        );
      } else if (entry.kind === 'fighter') {
        const f = entry.data;
        const groundY = engine.getFloorHeightAt(f.x, f.z, f.y + 6);
        this.drawGroundShadow(ctx, f.x, f.z, f.y, groundY, f.isBoss ? 48 : 38);
        this.drawFighter(ctx, engine, f, groundY, f.uid === p1LockedUid && f.state !== 'KO');
      } else if (entry.kind === 'item') {
        const it = entry.data;
        const groundY = engine.getFloorHeightAt(it.x, it.z, it.y + 6);
        this.drawGroundShadow(ctx, it.x, it.z, it.y, groundY, it.type === 'crate' ? 28 : 20);
        this.drawArenaItem(ctx, it, groundY);
      } else if (entry.kind === 'buff') {
        const b = entry.data;
        const groundY = engine.getFloorHeightAt(b.x, b.z, b.y + 6);
        this.drawGroundShadow(ctx, b.x, b.z, b.y, groundY, 22);
        this.drawBuffDrop(ctx, b, groundY, nowSec);
      } else {
        const p = entry.data;
        const groundY = engine.getFloorHeightAt(p.x, p.z, p.y + 6);
        this.drawGroundShadow(ctx, p.x, p.z, p.y, groundY, p.radius * 0.7);
        this.drawProjectile(ctx, p);
      }
    }

    // 5. Sky Tribulation Warning Circles, Black Hole Vortexes, Slash Arcs & Impact Particles (World Space)
    this.drawSkyHazards(ctx, engine, nowSec);
    this.drawVortexes(ctx, engine, nowSec);
    this.drawSlashArcs(ctx, engine);
    this.drawParticles(ctx, engine);

    // 6. Floating Damage & Event Callouts (World Space)
    this.drawCallouts(ctx, engine);

    ctx.restore(); // Exit world-space camera transform

    // 7. Full-Screen Xianxia Spell Spectacle (Bagua Magic Array, Speed Lines, Time-Freeze Flash & Cut-In Banner)
    if (engine.spellScreenFx) {
      this.drawSpellScreenEffect(ctx, engine);
    }

    // 8. Subtle screen-space vignette framing (keeps focus on active duel)
    const vig = ctx.createRadialGradient(
      ARENA_WIDTH * 0.5,
      ARENA_HEIGHT * 0.55,
      ARENA_WIDTH * 0.36,
      ARENA_WIDTH * 0.5,
      ARENA_HEIGHT * 0.52,
      ARENA_WIDTH * 0.74
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(6,9,14,0.44)');
    ctx.fillStyle = vig;
    ctx.fillRect(-30, -30, ARENA_WIDTH + 60, ARENA_HEIGHT + 60);

    ctx.restore();
  }

  private drawStageBackdrop(
    ctx: CanvasRenderingContext2D,
    stageId: StageId,
    cameraX: number,
    cameraY: number,
    dt: number
  ): void {
    const spec = STAGE_MAP[stageId];
    const cache = this.stageImages.get(stageId);
    const parallaxFactor = 0.42;
    const maxCam = Math.max(1, WORLD_WIDTH - ARENA_WIDTH);
    const bgWidth = ARENA_WIDTH + maxCam * parallaxFactor + 64;
    const bgX = -24 - cameraX * parallaxFactor;
    const skyRatio = Math.max(0, Math.min(1, cameraY / Math.max(1, MAX_CAMERA_Y)));

    // 1. Deep Nine-Heavens Celestial Sky Dome (always fills entire canvas even at y = 900!)
    const skyGrad = ctx.createLinearGradient(0, -24, 0, ARENA_HEIGHT + 24);
    skyGrad.addColorStop(0, '#050914');
    skyGrad.addColorStop(0.38, spec.fallbackGradient[0]);
    skyGrad.addColorStop(0.82, spec.fallbackGradient[1]);
    skyGrad.addColorStop(1, spec.fallbackGradient[2]);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-30, -30, ARENA_WIDTH + 60, ARENA_HEIGHT + 60);

    // 2. Celestial Sun/Moon Halo & Distant Nine-Heavens Stars (visible as fighters soar upward!)
    ctx.save();
    const moonX = ARENA_WIDTH * 0.72 - cameraX * 0.06;
    const moonY = 92 + cameraY * 0.22;
    const moonGlow = ctx.createRadialGradient(moonX, moonY, 12, moonX, moonY, 170);
    moonGlow.addColorStop(0, 'rgba(254, 249, 195, 0.42)');
    moonGlow.addColorStop(0.45, `${spec.ambientColor}30`);
    moonGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = moonGlow;
    ctx.beginPath();
    ctx.arc(moonX, moonY, 170, 0, Math.PI * 2);
    ctx.fill();

    // Crisp golden-jade moon disc
    ctx.fillStyle = 'rgba(254, 252, 232, 0.78)';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 30, 0, Math.PI * 2);
    ctx.fill();

    // High-altitude Nine-Heavens cosmic aurora ribbons when soaring high into the sky!
    if (skyRatio > 0.22) {
      const aurAlpha = Math.min(0.42, (skyRatio - 0.22) * 0.56);
      const aurGrad = ctx.createLinearGradient(0, 0, ARENA_WIDTH, 280);
      aurGrad.addColorStop(0, `rgba(99, 102, 241, ${aurAlpha * 0.8})`);
      aurGrad.addColorStop(0.5, `rgba(168, 85, 247, ${aurAlpha})`);
      aurGrad.addColorStop(1, `rgba(56, 189, 248, ${aurAlpha * 0.75})`);
      ctx.fillStyle = aurGrad;
      ctx.fillRect(-30, -30, ARENA_WIDTH + 60, 320);
    }

    // Twinkling high-altitude celestial stars (brighten dramatically when ascending into 1650px cosmos!)
    const starAlpha = 0.22 + skyRatio * 0.68;
    const starCount = skyRatio > 0.35 ? 52 : 28;
    ctx.fillStyle = '#FEF3C7';
    for (let i = 0; i < starCount; i++) {
      const sx = ((i * 197 + 43) % (ARENA_WIDTH + 80)) - 40;
      const sy = ((i * 113 + 19) % 440) - 60 + cameraY * 0.14;
      const sr = i % 3 === 0 ? 2.2 : 1.3;
      ctx.globalAlpha = starAlpha * (0.45 + 0.55 * Math.sin(performance.now() * 0.0022 + i));
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 3. Parallax Xianxia Landscape Backdrop Image (shifts downward smoothly as fighters rise into the sky)
    const imgY = -24 + cameraY * 0.76;
    const imgH = ARENA_MIN_Z + 110;
    if (cache && cache.loaded && !cache.failed) {
      ctx.drawImage(cache.img, bgX, imgY, bgWidth, imgH);
      // Light tonal grade for crisp cultivator contrast
      ctx.fillStyle = spec.floorTint;
      ctx.fillRect(-30, imgY, ARENA_WIDTH + 60, imgH);

      // Seamless top sky feather so rising above the backdrop image blends organically into Nine-Heavens sky
      const topFeather = ctx.createLinearGradient(0, imgY - 4, 0, imgY + 135);
      topFeather.addColorStop(0, spec.fallbackGradient[0]);
      topFeather.addColorStop(0.55, `${spec.fallbackGradient[0]}66`);
      topFeather.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = topFeather;
      ctx.fillRect(-30, imgY - 6, ARENA_WIDTH + 60, 144);
    }

    // 4. Drifting Parallax Auspicious Sky Cloud Ribbons (gives tremendous depth when fighting in the clouds!)
    ctx.save();
    for (const c of this.skyClouds) {
      c.x += c.speed * dt;
      if (c.x - c.w > ARENA_WIDTH + 140) {
        c.x = -c.w - 80;
      }
      const cy = c.y + cameraY * 0.56;
      if (cy < -90 || cy > ARENA_HEIGHT + 90) continue;
      ctx.globalAlpha = c.alpha * (0.75 + skyRatio * 0.45);
      ctx.fillStyle = stageId === 'temple' ? '#FEF3C7' : '#E2E8F0';
      ctx.beginPath();
      ctx.ellipse(c.x, cy, c.w * 0.5, c.h * 0.5, 0, 0, Math.PI * 2);
      ctx.ellipse(c.x - c.w * 0.26, cy + 5, c.w * 0.34, c.h * 0.42, 0, 0, Math.PI * 2);
      ctx.ellipse(c.x + c.w * 0.28, cy + 4, c.w * 0.32, c.h * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 5. Soft horizon transition blend into scrolling ground surface
    const groundScreenY = ARENA_MIN_Z - 42 + cameraY;
    if (groundScreenY < ARENA_HEIGHT + 40) {
      const blend = ctx.createLinearGradient(0, groundScreenY, 0, groundScreenY + 56);
      blend.addColorStop(0, 'rgba(10, 14, 22, 0)');
      blend.addColorStop(1, spec.groundColor);
      ctx.fillStyle = blend;
      ctx.fillRect(-30, groundScreenY, ARENA_WIDTH + 60, 60);
    }

    // 6. Drifting ambient spirit motes / petals / golden embers
    ctx.save();
    for (const e of this.ambientEmbers) {
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      if (e.y < -10) {
        e.y = ARENA_HEIGHT + 10;
        e.x = Math.random() * ARENA_WIDTH;
      }
      if (e.x < -10) e.x = ARENA_WIDTH + 10;
      if (e.x > ARENA_WIDTH + 10) e.x = -10;
      ctx.globalAlpha = e.a;
      ctx.fillStyle = spec.ambientColor;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawScrollingGround(ctx: CanvasRenderingContext2D, stageId: StageId): void {
    const spec = STAGE_MAP[stageId];
    const groundTop = ARENA_MIN_Z - 14;
    const groundH = ARENA_HEIGHT - groundTop + 36;

    ctx.save();

    // 1. Main scrollable courtyard / arena surface
    const gGrad = ctx.createLinearGradient(0, groundTop, 0, ARENA_HEIGHT + 24);
    gGrad.addColorStop(0, spec.groundColor);
    gGrad.addColorStop(0.65, spec.groundColor);
    gGrad.addColorStop(1, '#141820');
    ctx.fillStyle = gGrad;
    ctx.fillRect(-40, groundTop, WORLD_WIDTH + 80, groundH);

    // 2. Crisp rear curb / campus walkway divider
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.fillRect(0, groundTop, WORLD_WIDTH, 10);
    ctx.strokeStyle = spec.groundLineColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ARENA_MIN_X - 24, groundTop + 10);
    ctx.lineTo(ARENA_MAX_X + 24, groundTop + 10);
    ctx.stroke();

    // 3. Perspective tile seams / running track lines every 160px (gives crisp sense of running speed!)
    ctx.strokeStyle = spec.groundLineColor;
    ctx.lineWidth = 1.5;
    for (let gx = 120; gx < WORLD_WIDTH; gx += 160) {
      const tilt = ((gx - WORLD_WIDTH * 0.5) / WORLD_WIDTH) * 42;
      ctx.beginPath();
      ctx.moveTo(gx, groundTop + 10);
      ctx.lineTo(gx + tilt, ARENA_HEIGHT + 16);
      ctx.stroke();
    }

    // Horizontal running lanes (iconic Nekketsu schoolyard / dojo markings)
    ctx.strokeStyle = spec.groundLineColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(ARENA_MIN_X, 558);
    ctx.lineTo(ARENA_MAX_X, 558);
    ctx.moveTo(ARENA_MIN_X, 622);
    ctx.lineTo(ARENA_MAX_X, 622);
    ctx.stroke();

    // Stage-specific Xianxia carved Daoist stone array & center Bagua emblem
    const cx = WORLD_WIDTH * 0.5;
    ctx.strokeStyle = spec.ambientColor;
    ctx.globalAlpha = 0.28;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(cx, 620, 148, 34, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, 620, 96, 22, 0, 0, Math.PI * 2);
    ctx.stroke();
    // Subtle Taiji S-curve & eight trigram radial ticks
    ctx.lineWidth = 1.8;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 102, 620 + Math.sin(a) * 23);
      ctx.lineTo(cx + Math.cos(a) * 144, 620 + Math.sin(a) * 33);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 4. Left & Right Xianxia Spirit Boundary Pillars (结界灵柱)
    const drawBoundaryPillar = (wallX: number, isLeft: boolean) => {
      const dir = isLeft ? -1 : 1;
      // Lacquered vermilion/jade spirit pillar with golden cap
      ctx.fillStyle = stageId === 'rooftop' ? '#0F766E' : '#7F1D1D';
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 2;
      ctx.fillRect(wallX + dir * 16 - 7, groundTop - 108, 14, 122);
      ctx.strokeRect(wallX + dir * 16 - 7, groundTop - 108, 14, 122);

      // Golden finial cap
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(wallX + dir * 16 - 11, groundTop - 114, 22, 8);
      ctx.strokeRect(wallX + dir * 16 - 11, groundTop - 114, 22, 8);

      // Luminous Daoist spirit barrier line along Z axis
      ctx.strokeStyle = spec.ambientColor;
      ctx.globalAlpha = 0.48;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(wallX, ARENA_MIN_Z - 4);
      ctx.lineTo(wallX + dir * 12, ARENA_MAX_Z + 6);
      ctx.stroke();

      // Floating rune dashes on barrier
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = spec.ambientColor;
      for (let k = 0; k < 5; k++) {
        const py = ARENA_MIN_Z + 12 + k * 38;
        ctx.fillRect(wallX + dir * 6 - 3, py, 6, 12);
      }
      ctx.globalAlpha = 1;
    };

    drawBoundaryPillar(ARENA_MIN_X - 18, true);
    drawBoundaryPillar(ARENA_MAX_X + 18, false);

    ctx.restore();
  }

  private drawStructure(
    ctx: CanvasRenderingContext2D,
    s: StageStructure,
    stageId: StageId,
    nowSec: number,
    stageBuffReady: boolean,
    st?: { hp: number; maxHp: number; destroyed: boolean; hitFlash: number; shakeTimer: number }
  ): void {
    const x = s.x;
    const w = s.width;
    const h = s.height;
    const baseH = s.baseHeight ?? 0;
    const wallH = Math.max(8, h - baseH);
    const topY = s.zMin - h;
    const frontTopY = s.zMax - h;
    const depth = s.zMax - s.zMin;
    const outline = '#090D14';

    // Destroyed structure -> sky clouds vanish cleanly; ground buildings leave weathered stone/timber rubble decals!
    if (st?.destroyed) {
      if (s.isOneWay || s.kind === 'upper_deck') return;
      ctx.save();
      const baseGroundY = s.zMax - baseH;
      ctx.fillStyle = 'rgba(8, 12, 20, 0.42)';
      ctx.beginPath();
      ctx.ellipse(x + w * 0.5, baseGroundY - 2, w * 0.48, 12, 0, 0, Math.PI * 2);
      ctx.fill();

      const chunks = Math.max(5, Math.min(14, Math.floor(w / 42)));
      for (let i = 0; i < chunks; i++) {
        const frac = (i + 0.5) / chunks;
        const rx = x + frac * w + Math.sin(i * 7.3) * 14;
        const ry = baseGroundY - 6 + Math.cos(i * 4.1) * 5;
        const rw = 18 + (i % 3) * 11;
        const rh = 7 + (i % 2) * 5;
        ctx.fillStyle = i % 3 === 0 ? s.accentColor : i % 2 === 0 ? s.frontColor : s.topColor;
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.rect(rx - rw * 0.5, ry - rh, rw, rh);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.save();
    if (st && st.shakeTimer > 0) {
      const mag = (st.shakeTimer / 0.22) * 6;
      ctx.translate((Math.random() * 2 - 1) * mag, (Math.random() * 2 - 1) * mag * 0.6);
    }

    // Special Render Path: Floating Xianxia Cloud Island (One-way jump-through sky platform!)
    if (s.kind === 'cloud_platform') {
      const bob = Math.sin(nowSec * 2.1 + x * 0.012) * 2.5;
      const deckY = topY + bob;
      const deckFrontY = frontTopY + bob;

      // Soft spirit halo under cloud island
      const glow = ctx.createRadialGradient(
        x + w * 0.5,
        deckFrontY + 20,
        12,
        x + w * 0.5,
        deckFrontY + 20,
        w * 0.62
      );
      glow.addColorStop(0, `${s.accentColor}44`);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(x + w * 0.5, deckFrontY + 20, w * 0.6, 36, 0, 0, Math.PI * 2);
      ctx.fill();

      // Billowing layered auspicious cloud puffs (祥云底座)
      const puffs = Math.max(4, Math.floor(w / 58));
      ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
      for (let i = 0; i <= puffs; i++) {
        const px = x + (i / puffs) * w;
        const r = i === 0 || i === puffs ? 22 : 28 + (i % 2) * 7;
        ctx.beginPath();
        ctx.arc(px, deckFrontY + 18, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(148, 163, 184, 0.52)';
      for (let i = 1; i < puffs; i++) {
        const px = x + (i / puffs) * w;
        ctx.beginPath();
        ctx.ellipse(px, deckFrontY + 29, 32, 13, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Walkable floating jade-cloud slab
      ctx.fillStyle = s.topColor;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(x, deckY, w, depth, 10);
      ctx.fill();
      ctx.stroke();

      // Golden Daoist filigree border along top edge
      ctx.strokeStyle = s.trimColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x + 6, deckY + 4, w - 12, depth - 8, 6);
      ctx.stroke();

      // Front sculpted jade rim
      ctx.fillStyle = s.frontColor;
      ctx.fillRect(x + 4, deckFrontY - 2, w - 8, 12);
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 4, deckFrontY - 2, w - 8, 12);

      // Luminous gold trim strip
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x + 4, deckFrontY - 2, w - 8, 3.5);

      // Celestial Summit Cloud Buff Altar beacon (e.g. 九霄仙殿 at y=1180!)
      if (s.grantsBuffPad) {
        const padX = x + w * 0.5;
        const padY = deckY + depth * 0.5;
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 5.2);
        if (stageBuffReady) {
          const colGrad = ctx.createLinearGradient(padX, padY - 110, padX, padY + 4);
          colGrad.addColorStop(0, 'rgba(253, 224, 71, 0)');
          colGrad.addColorStop(1, `rgba(253, 224, 71, ${0.32 + pulse * 0.16})`);
          ctx.fillStyle = colGrad;
          ctx.fillRect(padX - 44, padY - 110, 88, 114);

          ctx.strokeStyle = `rgba(254, 240, 138, ${0.72 + pulse * 0.28})`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(padX, padY, 48 + pulse * 6, 16 + pulse * 2, 0, 0, Math.PI * 2);
          ctx.stroke();

          ctx.font = '800 13px "Noto Serif SC", "Noto Sans SC", serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = '#090D14';
          ctx.strokeText('▲ 登顶云巅 · 仙缘+法相25%', padX, padY - 30 + Math.sin(nowSec * 4.5) * 4);
          ctx.fillStyle = '#FEF08A';
          ctx.fillText('▲ 登顶云巅 · 仙缘+法相25%', padX, padY - 30 + Math.sin(nowSec * 4.5) * 4);
        }
      }

      // Subtle cloud summit nameplate (e.g. "九霄云巅")
      if (s.bannerText) {
        ctx.font = '700 13px "Noto Serif SC", "Noto Sans SC", serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#090D14';
        ctx.strokeText(s.bannerText, x + w * 0.5, deckFrontY + 26);
        ctx.fillStyle = '#FEF3C7';
        ctx.fillText(s.bannerText, x + w * 0.5, deckFrontY + 26);
      }

      // Destructible cloud damage overlay & mini HP bar when chipped
      if (st && st.hp < st.maxHp) {
        const hpRatio = Math.max(0, st.hp / Math.max(1, st.maxHp));
        if (st.hitFlash > 0) {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
          ctx.beginPath();
          ctx.roundRect(x, deckY, w, depth, 10);
          ctx.fill();
        }
        ctx.strokeStyle = hpRatio < 0.4 ? '#F59E0B' : '#090D14';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x + w * 0.35, deckY + 4);
        ctx.lineTo(x + w * 0.48, deckY + depth * 0.55);
        ctx.lineTo(x + w * 0.42, deckFrontY + 8);
        ctx.moveTo(x + w * 0.65, deckY + 6);
        ctx.lineTo(x + w * 0.58, deckFrontY + 6);
        ctx.stroke();

        const barW = Math.min(110, w * 0.52);
        const barX = x + (w - barW) * 0.5;
        const barY = deckY - 12;
        ctx.fillStyle = 'rgba(9, 13, 20, 0.85)';
        ctx.fillRect(barX, barY, barW, 5);
        ctx.fillStyle = hpRatio < 0.35 ? '#EF4444' : '#F59E0B';
        ctx.fillRect(barX + 1, barY + 1, (barW - 2) * hpRatio, 3);
      }

      ctx.restore();
      return;
    }

    // 1. Base contact shadow (projects onto ground or Layer 1 deck if stacked)
    ctx.fillStyle = 'rgba(5, 8, 14, 0.42)';
    ctx.fillRect(x - 10, s.zMax - baseH - 4, w + 20, 14);

    // 2. Grand Stage Classical Xianxia Pavilion Archway (仙宗飞檐牌坊 + 灯笼 + 鎏金牌匾)
    if (s.kind === 'grand_stage') {
      const towerH = 224;
      const eaveY = topY - towerH;
      const postW = 22;
      const pillarFill = stageId === 'rooftop' ? '#0F766E' : stageId === 'dockyard' ? '#1E3A5F' : '#881337';

      // Twin lacquered palace columns with gold bands
      const drawPalaceColumn = (px: number) => {
        ctx.fillStyle = pillarFill;
        ctx.strokeStyle = outline;
        ctx.lineWidth = 2.2;
        ctx.fillRect(px, eaveY + 12, postW, towerH - 6);
        ctx.strokeRect(px, eaveY + 12, postW, towerH - 6);

        // Carved stone pedestal
        ctx.fillStyle = '#CBD5E1';
        ctx.fillRect(px - 5, topY - 12, postW + 10, 14);
        ctx.strokeRect(px - 5, topY - 12, postW + 10, 14);

        // Golden decorative collar rings
        ctx.fillStyle = s.trimColor;
        for (const gy of [eaveY + 34, eaveY + 96, topY - 36]) {
          ctx.fillRect(px - 1, gy, postW + 2, 7);
        }
      };

      drawPalaceColumn(x + 18);
      drawPalaceColumn(x + w - 18 - postW);

      // Rear carved jade balustrade along back edge
      ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
      ctx.fillRect(x + 40, topY - 26, w - 80, 26);
      ctx.strokeStyle = s.trimColor;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(x + 40, topY - 26);
      ctx.lineTo(x + w - 40, topY - 26);
      ctx.stroke();

      // Upturned classical Chinese flying eaves roof beam (飞檐翘角)
      ctx.fillStyle = '#0F172A';
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x - 28, eaveY - 8);
      ctx.quadraticCurveTo(x + 12, eaveY + 6, x + 48, eaveY + 2);
      ctx.lineTo(x + w - 48, eaveY + 2);
      ctx.quadraticCurveTo(x + w - 12, eaveY + 6, x + w + 28, eaveY - 8);
      ctx.lineTo(x + w + 14, eaveY + 20);
      ctx.lineTo(x - 14, eaveY + 20);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Gold roof ridge trim
      ctx.strokeStyle = s.trimColor;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 22, eaveY - 5);
      ctx.quadraticCurveTo(x + 16, eaveY + 5, x + 52, eaveY + 3);
      ctx.lineTo(x + w - 52, eaveY + 3);
      ctx.quadraticCurveTo(x + w - 16, eaveY + 5, x + w + 22, eaveY - 5);
      ctx.stroke();

      // Warm swaying Daoist palace lanterns & subtle golden light shafts
      const lanternXs = [x + 96, x + 190, x + w - 190, x + w - 96];
      for (let i = 0; i < lanternXs.length; i++) {
        const lx = lanternXs[i];
        const sway = Math.sin(nowSec * 2.4 + i * 1.3) * 3;
        const ly = eaveY + 42;

        // Soft warm golden shaft
        const beam = ctx.createRadialGradient(lx + sway, ly, 4, lx + sway, ly, 66);
        beam.addColorStop(0, 'rgba(253, 224, 71, 0.32)');
        beam.addColorStop(1, 'rgba(253, 224, 71, 0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.arc(lx + sway, ly, 66, 0, Math.PI * 2);
        ctx.fill();

        // Hanging cord
        ctx.strokeStyle = s.trimColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(lx, eaveY + 20);
        ctx.lineTo(lx + sway, ly - 12);
        ctx.stroke();

        // Lantern body
        ctx.fillStyle = stageId === 'rooftop' ? '#F59E0B' : '#DC2626';
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(lx + sway, ly, 11, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Inner lantern candle core
        ctx.fillStyle = '#FEF08A';
        ctx.beginPath();
        ctx.ellipse(lx + sway, ly, 5, 8, 0, 0, Math.PI * 2);
        ctx.fill();

        // Gold caps & tassel
        ctx.fillStyle = '#F59E0B';
        ctx.fillRect(lx + sway - 6, ly - 15, 12, 3);
        ctx.fillRect(lx + sway - 6, ly + 12, 12, 3);
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(lx + sway, ly + 15);
        ctx.lineTo(lx + sway + sway * 0.5, ly + 28);
        ctx.stroke();
      }

      // Gilded Calligraphic Plaque (仙宗牌匾)
      if (s.bannerText) {
        const signW = 328;
        const signH = 46;
        const signX = x + (w - signW) * 0.5;
        const signY = eaveY - 12;

        ctx.fillStyle = '#180F14';
        ctx.strokeStyle = s.trimColor;
        ctx.lineWidth = 3;
        ctx.fillRect(signX, signY, signW, signH);
        ctx.strokeRect(signX, signY, signW, signH);

        ctx.strokeStyle = outline;
        ctx.lineWidth = 2;
        ctx.strokeRect(signX - 2, signY - 2, signW + 4, signH + 4);

        ctx.font = '800 22px "Noto Serif SC", "Noto Sans SC", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#090D14';
        ctx.fillText(s.bannerText, signX + signW * 0.5 + 2, signY + signH * 0.5 + 2);
        ctx.fillStyle = '#FEF3C7';
        ctx.fillText(s.bannerText, signX + signW * 0.5, signY + signH * 0.5);
        ctx.textBaseline = 'alphabetic';
      }
    }

    // 3. Climbable Side Ramps / Stairs (Left & Right)
    const drawRampStairs = (isLeft: boolean, rampW: number) => {
      const steps = s.kind === 'upper_deck' ? 5 : 6;
      const startX = isLeft ? x - rampW : x + w;
      const stepW = rampW / steps;
      const stepH = wallH / steps;

      for (let i = 0; i < steps; i++) {
        // Step index 0 is lowest (outer), steps-1 is highest (touching stage)
        const level = isLeft ? i + 1 : steps - i;
        const sx = startX + i * stepW;
        const rise = level * stepH;
        const sh = baseH + rise;
        const sTopY = s.zMin - sh;
        const sFrontTopY = s.zMax - sh;

        // Step walkable top tread
        ctx.fillStyle = s.topColor;
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.6;
        ctx.fillRect(sx, sTopY, stepW + 0.5, depth);
        ctx.strokeRect(sx, sTopY, stepW + 0.5, depth);

        // Step front riser (sits flush on baseH)
        ctx.fillStyle = s.frontColor;
        ctx.fillRect(sx, sFrontTopY, stepW + 0.5, rise);
        ctx.strokeRect(sx, sFrontTopY, stepW + 0.5, rise);

        // Bright nosing trim so players immediately spot climbable stairs!
        ctx.fillStyle = s.trimColor;
        ctx.fillRect(sx + 1, sFrontTopY, stepW - 1, 3.5);
      }
    };

    if (s.rampLeft && s.rampLeft > 0) drawRampStairs(true, s.rampLeft);
    if (s.rampRight && s.rampRight > 0) drawRampStairs(false, s.rampRight);

    // 4. Walkable Top Deck Surface
    ctx.fillStyle = s.topColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.5;
    ctx.fillRect(x, topY, w, depth);
    ctx.strokeRect(x, topY, w, depth);

    // Top deck surface detail (wooden planks / concrete panels)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
    ctx.lineWidth = 1.2;
    if (
      s.kind === 'grand_stage' ||
      s.kind === 'upper_deck' ||
      s.kind === 'bleacher' ||
      s.kind === 'dojo_deck'
    ) {
      // Horizontal wood planks
      for (let py = topY + 16; py < frontTopY - 4; py += 16) {
        ctx.beginPath();
        ctx.moveTo(x + 2, py);
        ctx.lineTo(x + w - 2, py);
        ctx.stroke();
      }
      // Subtle center stage plank sheen
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fillRect(x + 6, topY + 4, w - 12, 10);
    } else {
      // Concrete / metal roof seams
      for (let px = x + 48; px < x + w - 16; px += 48) {
        ctx.beginPath();
        ctx.moveTo(px, topY + 2);
        ctx.lineTo(px, frontTopY - 2);
        ctx.stroke();
      }
    }

    // Layer 2 Upper Deck Back Safety Rail + Live Stage Buff Pad!
    if (s.kind === 'upper_deck') {
      // Subtle back rail posts
      ctx.strokeStyle = s.trimColor;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x + 8, topY - 14);
      ctx.lineTo(x + w - 8, topY - 14);
      ctx.stroke();
      for (let rx = x + 16; rx <= x + w - 16; rx += 56) {
        ctx.beginPath();
        ctx.moveTo(rx, topY - 14);
        ctx.lineTo(rx, topY);
        ctx.stroke();
      }

      if (s.grantsBuffPad) {
        const padX = x + w * 0.5;
        const padY = topY + depth * 0.5;
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 5.2);

        if (stageBuffReady) {
          // Warm golden beacon column rising from Layer 2 Buff Pad
          const colGrad = ctx.createLinearGradient(padX, padY - 76, padX, padY + 4);
          colGrad.addColorStop(0, 'rgba(251, 191, 36, 0)');
          colGrad.addColorStop(1, `rgba(251, 191, 36, ${0.26 + pulse * 0.14})`);
          ctx.fillStyle = colGrad;
          ctx.fillRect(padX - 38, padY - 76, 76, 80);

          // Concentric golden energy pad rings
          ctx.strokeStyle = `rgba(253, 224, 71, ${0.65 + pulse * 0.35})`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(padX, padY, 44 + pulse * 5, 16 + pulse * 2, 0, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = `rgba(245, 158, 11, ${0.24 + pulse * 0.14})`;
          ctx.beginPath();
          ctx.ellipse(padX, padY, 34, 12, 0, 0, Math.PI * 2);
          ctx.fill();

          // Floating crystal emblem above the pad
          const bob = Math.sin(nowSec * 4.5) * 5;
          const cy = padY - 26 + bob;
          ctx.fillStyle = '#FDE047';
          ctx.strokeStyle = '#090D14';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(padX, cy - 11);
          ctx.lineTo(padX + 9, cy);
          ctx.lineTo(padX, cy + 11);
          ctx.lineTo(padX - 9, cy);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          ctx.font = '800 13px "Noto Serif SC", "Noto Sans SC", serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = '#090D14';
          ctx.strokeText('▲ 登台领仙缘增益', padX, cy - 17);
          ctx.fillStyle = '#FEF08A';
          ctx.fillText('▲ 登台领仙缘增益', padX, cy - 17);
        } else {
          // Recharging dim ring
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.ellipse(padX, padY, 38, 13, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '700 11px "Noto Sans SC", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
          ctx.fillText('聚灵充能中...', padX, padY + 4);
        }
      }
    }

    // 5. Front Vertical Facade Wall
    ctx.fillStyle = s.frontColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.5;
    ctx.fillRect(x, frontTopY, w, wallH);
    ctx.strokeRect(x, frontTopY, w, wallH);

    // Architectural Facade Detailing by Structure Kind (Chinese Xianxia Carved Stone & Jade Reliefs)
    if (s.kind === 'grand_stage') {
      // Carved stone relief panels with gilded borders along Grand Stage plinth
      ctx.strokeStyle = `${s.trimColor}88`;
      ctx.lineWidth = 1.8;
      for (let sx = x + 36; sx < x + w - 40; sx += 76) {
        const panelW = Math.min(54, x + w - sx - 16);
        if (panelW < 24) break;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.fillRect(sx, frontTopY + 13, panelW, Math.max(12, wallH - 24));
        ctx.strokeRect(sx, frontTopY + 13, panelW, Math.max(12, wallH - 24));
        // Diamond Daoist relief inset
        const mx = sx + panelW * 0.5;
        const my = frontTopY + 13 + Math.max(12, wallH - 24) * 0.5;
        ctx.beginPath();
        ctx.moveTo(mx, my - 7);
        ctx.lineTo(mx + 12, my);
        ctx.lineTo(mx, my + 7);
        ctx.lineTo(mx - 12, my);
        ctx.closePath();
        ctx.stroke();
      }
      // Crisp bright stage deck front lip
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x, frontTopY, w, 6);
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, frontTopY, w, wallH);
    } else if (s.kind === 'upper_deck') {
      // Layer 2 Elevated VIP Stage Tier with spotlight bulbs & emblem plaque
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      for (let sx = x + 28; sx < x + w - 28; sx += 64) {
        ctx.fillRect(sx, frontTopY + 12, 36, Math.max(12, wallH - 24));
      }
      // Stage floor spotlight bulbs along the upper deck lip
      for (let lx = x + 22; lx < x + w - 14; lx += 34) {
        const glow = 0.55 + 0.45 * Math.sin(nowSec * 6 + lx * 0.05);
        ctx.fillStyle = stageBuffReady ? `rgba(254, 240, 138, ${glow})` : 'rgba(148, 163, 184, 0.5)';
        ctx.beginPath();
        ctx.arc(lx, frontTopY + 10, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      // Center badge on front face
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(x + w * 0.5 - 64, frontTopY + wallH * 0.5 - 10, 128, 22);
      ctx.strokeStyle = s.trimColor;
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x + w * 0.5 - 64, frontTopY + wallH * 0.5 - 10, 128, 22);
      ctx.font = '800 12px "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = stageBuffReady ? '#FDE047' : '#94A3B8';
      ctx.fillText(s.bannerText || '2F 登台增益点', x + w * 0.5, frontTopY + wallH * 0.5 + 5);

      // Golden front deck lip
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x, frontTopY, w, 5);
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, frontTopY, w, wallH);
    } else if (s.kind === 'speaker') {
      // Twin concert woofer cones that subtly thump!
      const pulse = 1 + Math.sin(nowSec * 9.5) * 0.04;
      const cx = x + w * 0.5;
      const centers = [frontTopY + wallH * 0.3, frontTopY + wallH * 0.72];
      for (const cy of centers) {
        const r = Math.min(w * 0.34, wallH * 0.19) * pulse;
        ctx.fillStyle = '#1E293B';
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#090D14';
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.65, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = s.accentColor;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      }
      // Corner steel trim
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x, frontTopY, w, 4);
    } else if (s.kind === 'kiosk') {
      // School Tuck Shop / Rooftop Booth with striped awning + warm counter window
      const awningH = 22;
      const stripeW = 24;
      for (let sx = x; sx < x + w; sx += stripeW) {
        ctx.fillStyle = ((sx - x) / stripeW) % 2 === 0 ? s.accentColor : s.trimColor;
        ctx.fillRect(sx, frontTopY + 4, Math.min(stripeW, x + w - sx), awningH);
      }
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, frontTopY + 4, w, awningH);

      // Serving counter window (warm nostalgic Kunio-kun shop glow)
      const winX = x + 26;
      const winW = w * 0.55;
      const winY = frontTopY + awningH + 10;
      const winH = Math.max(18, wallH - awningH - 22);
      ctx.fillStyle = '#FEF3C7';
      ctx.fillRect(winX, winY, winW, winH);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.35)';
      ctx.fillRect(winX, winY, winW, winH * 0.45);
      ctx.strokeStyle = outline;
      ctx.lineWidth = 2.2;
      ctx.strokeRect(winX, winY, winW, winH);
      // Window mullions
      ctx.beginPath();
      ctx.moveTo(winX + winW * 0.5, winY);
      ctx.lineTo(winX + winW * 0.5, winY + winH);
      ctx.stroke();

      // Side vending machine graphic
      const vmX = x + w - 82;
      const vmY = frontTopY + awningH + 8;
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(vmX, vmY, 56, Math.max(20, wallH - awningH - 12));
      ctx.strokeRect(vmX, vmY, 56, Math.max(20, wallH - awningH - 12));
      ctx.fillStyle = '#E0F2FE';
      ctx.fillRect(vmX + 6, vmY + 6, 44, 24);

      if (s.bannerText) {
        ctx.fillStyle = '#0F172A';
        ctx.fillRect(x + 14, topY - 24, 140, 24);
        ctx.strokeStyle = s.accentColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 14, topY - 24, 140, 24);
        ctx.font = '800 13px "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(s.bannerText, x + 84, topY - 8);
      }
    } else if (s.kind === 'bleacher') {
      // Multi-tier schoolyard spectator bleacher tiers
      const rows = 3;
      for (let r = 0; r < rows; r++) {
        const ry = frontTopY + 10 + r * ((wallH - 14) / rows);
        ctx.fillStyle = '#A16236';
        ctx.fillRect(x + 8, ry, w - 16, 10);
        ctx.strokeStyle = outline;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 8, ry, w - 16, 10);
      }
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x, frontTopY, w, 5);
    } else if (s.kind === 'container') {
      // Corrugated steel shipping container ribs
      for (let sx = x + 12; sx < x + w - 8; sx += 18) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
        ctx.fillRect(sx, frontTopY + 8, 6, Math.max(8, wallH - 16));
        ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
        ctx.fillRect(sx + 6, frontTopY + 8, 3, Math.max(8, wallH - 16));
      }
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x, frontTopY, w, 6);
      ctx.fillRect(x, frontTopY + wallH - 6, w, 6);
    } else {
      // Dojo deck / Temple stone altar masonry
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = 2;
      for (let sx = x + 40; sx < x + w - 10; sx += 56) {
        ctx.beginPath();
        ctx.moveTo(sx, frontTopY);
        ctx.lineTo(sx, frontTopY + wallH);
        ctx.stroke();
      }
      ctx.fillStyle = s.trimColor;
      ctx.fillRect(x, frontTopY, w, 5);
    }

    // Destructible Building Fracture Cracks, Hit-Flash & Mini Durability Bar
    if (st && st.hp < st.maxHp) {
      const hpRatio = Math.max(0, st.hp / Math.max(1, st.maxHp));
      const crackCount = hpRatio < 0.35 ? 4 : hpRatio < 0.7 ? 2 : 1;

      if (st.hitFlash > 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
        ctx.fillRect(x, topY, w, depth + wallH);
      }

      ctx.strokeStyle = hpRatio < 0.35 ? '#F59E0B' : '#090D14';
      ctx.lineWidth = hpRatio < 0.35 ? 2.6 : 2;
      for (let c = 0; c < crackCount; c++) {
        const cx = x + ((c + 1) / (crackCount + 1)) * w;
        ctx.beginPath();
        ctx.moveTo(cx, frontTopY);
        ctx.lineTo(cx - 12, frontTopY + wallH * 0.34);
        ctx.lineTo(cx + 9, frontTopY + wallH * 0.66);
        ctx.lineTo(cx - 6, frontTopY + wallH);
        ctx.stroke();
      }

      const barW = Math.min(130, Math.max(64, w * 0.36));
      const barX = x + (w - barW) * 0.5;
      const barY = topY - 14;
      ctx.fillStyle = 'rgba(9, 13, 20, 0.88)';
      ctx.fillRect(barX, barY, barW, 6);
      ctx.fillStyle = hpRatio < 0.35 ? '#EF4444' : hpRatio < 0.68 ? '#F59E0B' : '#34D399';
      ctx.fillRect(barX + 1, barY + 1, (barW - 2) * hpRatio, 4);
    }

    ctx.restore();
  }

  private drawGroundShadow(
    ctx: CanvasRenderingContext2D,
    x: number,
    z: number,
    y: number,
    groundY: number,
    baseRadius: number
  ): void {
    const altitude = Math.max(0, y - groundY);
    const scale = Math.max(0.35, 1 - altitude / 420);
    ctx.save();
    ctx.fillStyle = `rgba(4, 7, 12, ${0.56 * scale})`;
    ctx.beginPath();
    ctx.ellipse(x, z - groundY + 4, baseRadius * scale, baseRadius * 0.34 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawFighter(
    ctx: CanvasRenderingContext2D,
    engine: CombatEngine,
    f: FighterEntity,
    groundY: number,
    isLockedTarget: boolean
  ): void {
    const profile = FIGHTER_ROSTER[f.fighterId];
    const depthScale = 0.92 + ((f.z - ARENA_MIN_Z) / (ARENA_MAX_Z - ARENA_MIN_Z)) * 0.14;
    const bossScale = f.isBoss ? 1.18 : 1.0;
    const awakenScale = f.awakenTimer > 0 ? 1.12 : 1.0;
    const totalScale = depthScale * bossScale * awakenScale;

    // 0. Nine-Heavens Awaken Golden Avatar Wings & Sun-Disk Halo (九霄法相真身)
    if (f.awakenTimer > 0 && f.state !== 'KO') {
      const cx = f.x;
      const cy = f.z - f.y - 54 * totalScale;
      const flap = Math.sin(f.animTime * 9.5) * 8;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // Radiant golden sun-disk halo behind head
      const haloGrad = ctx.createRadialGradient(cx, cy - 12, 8, cx, cy - 12, 74 * totalScale);
      haloGrad.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
      haloGrad.addColorStop(0.45, 'rgba(250, 204, 21, 0.45)');
      haloGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy - 12, 74 * totalScale, 0, Math.PI * 2);
      ctx.fill();

      // Rotating golden dharma wheel behind back
      ctx.save();
      ctx.translate(cx, cy - 10);
      ctx.rotate(f.animTime * 2.4);
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, 44 * totalScale, 0, Math.PI * 2);
      ctx.stroke();
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 34 * totalScale, Math.sin(a) * 34 * totalScale);
        ctx.lineTo(Math.cos(a) * 52 * totalScale, Math.sin(a) * 52 * totalScale);
        ctx.stroke();
      }
      ctx.restore();

      // Twin luminous spirit-flame wings!
      for (const side of [-1, 1]) {
        ctx.fillStyle = 'rgba(253, 224, 71, 0.36)';
        ctx.strokeStyle = '#FEF08A';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + side * 10, cy);
        ctx.quadraticCurveTo(
          cx + side * 66 * totalScale,
          cy - 44 * totalScale + flap,
          cx + side * 88 * totalScale,
          cy - 18 * totalScale + flap
        );
        ctx.quadraticCurveTo(
          cx + side * 62 * totalScale,
          cy + 12 * totalScale + flap * 0.5,
          cx + side * 12,
          cy + 14
        );
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 0b. 神通 · 太虚剑影分身 (Astral Mirror Phantom Clone hovering beside P1)
    const cloneLv = engine.getUpgradeLevel(f, 'astral_clone');
    if (cloneLv >= 1 && f.state !== 'KO') {
      const bob = Math.sin(f.animTime * 5.2) * 8;
      const cloneX = f.x - f.facing * 56;
      const cloneScreenY = f.z - (f.y + 72) + bob;
      ctx.save();
      ctx.globalAlpha = 0.52;
      this.drawFighterBody(ctx, f, cloneX, cloneScreenY, f.facing, totalScale * 0.84, f.state, '#22D3EE');
      ctx.restore();
    }

    // Draw motion afterimages first
    for (const img of f.afterimages) {
      ctx.save();
      ctx.globalAlpha = img.alpha * 0.45;
      this.drawFighterBody(ctx, f, img.x, img.z - img.y, img.facing, totalScale, img.state, img.color);
      ctx.restore();
    }

    // Invulnerability blink
    const blinkAlpha =
      f.invulnTimer > 0 && Math.floor(f.animTime * 22) % 2 === 0 ? 0.62 : 1.0;

    ctx.save();
    ctx.globalAlpha = blinkAlpha;

    // Grounded OTG vulnerability glow ring (projects onto stage surface if knocked down on stage!)
    if (f.state === 'KNOCKDOWN' && f.otgVulnerable) {
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.72)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.ellipse(f.x, f.z - groundY + 2, 46, 15, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Active random Buff colored floor ring + power aura
    if (f.activeBuff && f.state !== 'KO') {
      const bSpec = BUFF_SPECS[f.activeBuff.type];
      const bPulse = 0.55 + 0.45 * Math.sin(f.animTime * 9);
      ctx.strokeStyle = bSpec.color;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(
        f.x,
        f.z - groundY + 2,
        (36 + bPulse * 5) * totalScale,
        (12 + bPulse * 2) * totalScale,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = blinkAlpha * (0.22 + bPulse * 0.14);
      ctx.fillStyle = bSpec.color;
      ctx.beginPath();
      ctx.ellipse(
        f.x,
        f.z - f.y - 46 * totalScale,
        32 * totalScale,
        48 * totalScale,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }

    // Super armor golden aura
    if (f.superArmorTimer > 0) {
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(f.x, f.z - f.y - 46 * totalScale, 36 * totalScale, 52 * totalScale, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (f.invulnTimer > 0.18 && f.state !== 'KO') {
      // Clear cyan wake-up / protection invulnerability shimmer halo
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(f.x, f.z - f.y - 46 * totalScale, 34 * totalScale, 50 * totalScale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Draw articulated arcade fighter silhouette & outfit
    const flashOverride = f.hitFlashTimer > 0 ? '#FFFFFF' : null;
    this.drawFighterBody(
      ctx,
      f,
      f.x,
      f.z - f.y,
      f.facing,
      totalScale,
      f.state,
      flashOverride
    );

    // Overhead team marker (P1 red chevron / P2 blue chevron / Boss crown)
    if (f.state !== 'KO') {
      const markerY = f.z - f.y - 110 * totalScale;
      ctx.fillStyle = f.team === 0 ? '#EF4444' : f.isBoss ? '#F59E0B' : '#38BDF8';
      ctx.beginPath();
      ctx.moveTo(f.x, markerY + 8);
      ctx.lineTo(f.x - 7, markerY);
      ctx.lineTo(f.x + 7, markerY);
      ctx.closePath();
      ctx.fill();

      // Tiny overhead HP bar for secondary survival enemies (slot >= 2)
      if (f.slot >= 2) {
        const bw = 46;
        ctx.fillStyle = 'rgba(10, 14, 20, 0.8)';
        ctx.fillRect(f.x - bw / 2, markerY - 9, bw, 5);
        ctx.fillStyle = '#EF4444';
        ctx.fillRect(f.x - bw / 2 + 1, markerY - 8, (bw - 2) * (f.hp / f.maxHp), 3);
      }

      // Dizzy orbiting stars
      if (f.state === 'DIZZY') {
        for (let s = 0; s < 3; s++) {
          const ang = f.animTime * 6 + (s * Math.PI * 2) / 3;
          const sx = f.x + Math.cos(ang) * 24;
          const sy = f.z - f.y - 96 * totalScale + Math.sin(ang) * 7;
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.arc(sx, sy, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 神通 · 周天护体剑阵 (Orbiting Spirit Swords that auto-slice foes & intercept projectiles!)
      const orbitLv = engine.getUpgradeLevel(f, 'orbit_swords');
      if (orbitLv >= 1) {
        const count = orbitLv * 2;
        const orbitR = 78;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let s = 0; s < count; s++) {
          const ang = f.orbitAngle + (s * Math.PI * 2) / count;
          const sx = f.x + Math.cos(ang) * orbitR;
          const sy = f.z - (f.y + 48 + Math.sin(ang) * (orbitR * 0.56));
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(ang + Math.PI * 0.5);
          // Luminous cyan-gold flying sword blade
          ctx.fillStyle = '#22D3EE';
          ctx.beginPath();
          ctx.moveTo(22, 0);
          ctx.lineTo(6, -5);
          ctx.lineTo(-16, -2.5);
          ctx.lineTo(-20, 0);
          ctx.lineTo(-16, 2.5);
          ctx.lineTo(6, 5);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(-12, -1.2, 28, 2.4);
          ctx.fillStyle = '#FDE047';
          ctx.fillRect(-14, -6.5, 3, 13);
          ctx.restore();
        }
        ctx.restore();
      }
    }

    // Sky Hover Luminous Lotus / Cloud Pedestal when hovering mid-air (御空悬停)
    if (f.isHovering && f.state !== 'KO') {
      const hoverRatio = Math.max(0, Math.min(1, f.airHoverEnergy / Math.max(0.1, f.maxAirHoverEnergy)));
      const pulse = 0.65 + 0.35 * Math.sin(f.animTime * 11);
      const footY = f.z - f.y + 2;
      ctx.save();
      const cloudGlow = ctx.createRadialGradient(f.x, footY, 4, f.x, footY, 44 * totalScale);
      cloudGlow.addColorStop(0, 'rgba(236, 253, 245, 0.82)');
      cloudGlow.addColorStop(0.55, 'rgba(52, 211, 153, 0.38)');
      cloudGlow.addColorStop(1, 'rgba(52, 211, 153, 0)');
      ctx.fillStyle = cloudGlow;
      ctx.beginPath();
      ctx.ellipse(f.x, footY, 44 * totalScale, 15 * totalScale, 0, 0, Math.PI * 2);
      ctx.fill();

      // Remaining sky hover energy arc around cloud feet
      ctx.strokeStyle = hoverRatio > 0.25 ? '#6EE7B7' : '#FBBF24';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(
        f.x,
        footY,
        (30 + pulse * 3) * totalScale,
        (10 + pulse * 1.2) * totalScale,
        0,
        -Math.PI * 0.5,
        -Math.PI * 0.5 + Math.PI * 2 * hoverRatio
      );
      ctx.stroke();
      ctx.restore();
    }

    // Auto-Lock Daoist Target Reticle (剑意自动锁敌准星)
    if (isLockedTarget) {
      const cx = f.x;
      const cy = f.z - f.y - 48 * totalScale;
      const r = (42 + Math.sin(f.animTime * 8) * 3) * totalScale;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(f.animTime * 2.2);
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // 4 crisp corner lock brackets
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.6;
      for (let k = 0; k < 4; k++) {
        ctx.rotate(Math.PI * 0.5);
        ctx.beginPath();
        ctx.moveTo(r - 7, -6);
        ctx.lineTo(r + 4, 0);
        ctx.lineTo(r - 7, 6);
        ctx.stroke();
      }
      ctx.restore();

      // Compact "锁敌" tag above locked foe
      ctx.save();
      ctx.font = '800 11px "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#090D14';
      const labelY = f.z - f.y - 122 * totalScale;
      ctx.strokeText('锁敌', cx, labelY);
      ctx.fillStyle = '#FDE047';
      ctx.fillText('锁敌', cx, labelY);
      ctx.restore();
    }

    // 360° Rotating Bagua Absorb & Rebound Barrier when defending (乾坤护盾 · 吸收反弹)
    if (f.state === 'DEFEND') {
      const cx = f.x;
      const cy = f.z - f.y - 48 * totalScale;
      const radius = 44 * totalScale;
      const absRatio = Math.max(0, Math.min(1, f.absorbEnergy / Math.max(1, f.maxAbsorbEnergy)));
      const isParryWindow = f.guardHoldTimer <= 0.30;
      const hasAbsorb = f.absorbEnergy >= 15;
      const shieldColor = isParryWindow ? '#FEF08A' : hasAbsorb ? '#F59E0B' : '#38BDF8';

      ctx.save();
      // Translucent spherical Daoist barrier fill
      const barrierGrad = ctx.createRadialGradient(cx, cy, radius * 0.2, cx, cy, radius);
      barrierGrad.addColorStop(0, 'rgba(255, 255, 255, 0.04)');
      barrierGrad.addColorStop(
        0.72,
        hasAbsorb ? 'rgba(245, 158, 11, 0.22)' : 'rgba(56, 189, 248, 0.16)'
      );
      barrierGrad.addColorStop(
        1,
        isParryWindow ? 'rgba(254, 240, 138, 0.52)' : hasAbsorb ? 'rgba(250, 204, 21, 0.45)' : 'rgba(56, 189, 248, 0.36)'
      );
      ctx.fillStyle = barrierGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // Rotating octagonal Bagua outer ring
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(f.animTime * (hasAbsorb ? 3.8 : 2.1));
      ctx.strokeStyle = shieldColor;
      ctx.lineWidth = isParryWindow ? 3.5 : 2.6;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const ang = (i * Math.PI) / 4;
        const px = Math.cos(ang) * radius;
        const py = Math.sin(ang) * radius;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();

      // Inner counter-rotating absorb charge arc
      if (absRatio > 0.02) {
        ctx.rotate(-f.animTime * 6.5);
        ctx.strokeStyle = '#FEF08A';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(0, 0, radius - 7, 0, Math.PI * 2 * absRatio);
        ctx.stroke();
      }
      ctx.restore();

      // Floating absorb counter right above shield so player knows rebound is charged!
      if (f.absorbEnergy > 0) {
        ctx.font = '800 12px "Noto Sans SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#090D14';
        const txt = hasAbsorb ? `吸能 +${Math.round(f.absorbEnergy)} 松L反弹!` : `吸能 +${Math.round(f.absorbEnergy)}`;
        ctx.strokeText(txt, cx, cy - radius - 10);
        ctx.fillStyle = hasAbsorb ? '#FEF08A' : '#7DD3FC';
        ctx.fillText(txt, cx, cy - radius - 10);
      }
      ctx.restore();
    }

    ctx.restore();
    void profile;
  }

  private drawFighterBody(
    ctx: CanvasRenderingContext2D,
    f: FighterEntity,
    screenX: number,
    screenY: number,
    facing: -1 | 1,
    scale: number,
    state: FighterEntity['state'],
    tintOverride: string | null
  ): void {
    const profile = FIGHTER_ROSTER[f.fighterId];
    const pal = profile.palette;
    const primary = tintOverride ?? pal.primary;
    const secondary = tintOverride ?? pal.secondary;
    const accent = tintOverride ?? pal.accent;
    const skin = tintOverride ?? pal.skin;
    const hair = tintOverride ?? pal.hair;
    const outline = tintOverride ? '#FFFFFF' : '#090D14';

    const t = f.animTime;
    const p = Math.min(1, f.stateTimer / Math.max(0.01, f.stateDuration));

    ctx.save();
    ctx.translate(screenX, screenY);
    ctx.scale(facing * scale * f.squashX, scale * f.squashY);

    // Handle full-body rotation states (Knockdown / Launched / KO / Ukemi roll)
    let bodyRot = 0;
    let bodyYOffset = 0;
    if (state === 'KNOCKDOWN' || state === 'KO') {
      bodyRot = -Math.PI * 0.48;
      bodyYOffset = -12;
    } else if (state === 'LAUNCHED') {
      bodyRot = -0.65 - Math.min(0.6, Math.abs(f.vy) / 900);
      bodyYOffset = -16;
    } else if (state === 'UKEMI') {
      bodyRot = p * Math.PI * 2;
      bodyYOffset = -28;
    } else if (state === 'RUN') {
      bodyRot = 0.24;
    } else if (state === 'DASH') {
      bodyRot = 0.38;
      bodyYOffset = -6;
    } else if (state === 'HURT') {
      bodyRot = -0.22;
    } else if (state === 'DIZZY') {
      bodyRot = Math.sin(t * 7) * 0.14;
    }

    ctx.translate(0, bodyYOffset);
    ctx.rotate(bodyRot);

    // Compute procedural limb pose angles
    let torsoBob = Math.sin(t * 5.2) * 2.2;
    let legLAng = 0.16;
    let legRAng = -0.18;
    let armBackAng = -0.5;
    let armFrontAng = 0.45;
    let armFrontExt = 0;
    let weaponAngle = -0.35;

    if (state === 'WALK') {
      const cyc = Math.sin(t * 11);
      legLAng = cyc * 0.48;
      legRAng = -cyc * 0.48;
      armBackAng = -cyc * 0.42;
      armFrontAng = cyc * 0.42 + 0.2;
      torsoBob = Math.abs(cyc) * -3.5;
    } else if (state === 'RUN') {
      const cyc = Math.sin(t * 18);
      legLAng = cyc * 0.85;
      legRAng = -cyc * 0.85;
      armBackAng = -cyc * 0.75;
      armFrontAng = cyc * 0.75;
      torsoBob = Math.abs(cyc) * -5;
    } else if (state === 'JUMP') {
      legLAng = -0.5;
      legRAng = 0.42;
      armBackAng = -0.9;
      armFrontAng = -0.3;
    } else if (state === 'DEFEND') {
      legLAng = 0.25;
      legRAng = -0.32;
      armBackAng = 0.85;
      armFrontAng = 1.15;
      torsoBob = 4;
    } else if (state === 'ATTACK_1') {
      const swing = Math.sin(p * Math.PI);
      armFrontAng = -0.15 + swing * 1.35;
      armFrontExt = swing * 16;
      weaponAngle = -1.2 + swing * 2.4;
      legLAng = 0.35;
      legRAng = -0.4;
    } else if (state === 'ATTACK_2') {
      const swing = Math.sin(p * Math.PI);
      armBackAng = -0.2 + swing * 1.45;
      armFrontAng = -0.5;
      armFrontExt = swing * 18;
      weaponAngle = 1.4 - swing * 2.6;
      legLAng = -0.35;
      legRAng = 0.42;
    } else if (state === 'ATTACK_3') {
      // High roundhouse kick / slash
      const swing = Math.sin(p * Math.PI);
      legRAng = -0.2 + swing * 1.55;
      legLAng = -0.25;
      armFrontAng = -0.7 + swing * 1.2;
      weaponAngle = -1.5 + swing * 2.8;
    } else if (state === 'ATTACK_4' || state === 'RUN_ATTACK') {
      // Heavy finisher lunge
      const swing = Math.sin(p * Math.PI);
      armFrontAng = -0.6 + swing * 1.9;
      armBackAng = -0.9 + swing * 1.3;
      armFrontExt = swing * 22;
      weaponAngle = -1.7 + swing * 3.2;
      legLAng = 0.55;
      legRAng = -0.6;
    } else if (state === 'JUMP_ATTACK') {
      // Flying jump kick
      legRAng = 1.15;
      legLAng = -0.65;
      armFrontAng = 0.9;
      weaponAngle = 0.6;
    } else if (state === 'OTG_ATTACK') {
      // Crushing downward stomp / ground slam
      const swing = Math.sin(p * Math.PI);
      legRAng = 0.85 * swing;
      armFrontAng = 0.6 + swing * 1.4;
      weaponAngle = -0.4 + swing * 2.2;
      torsoBob = 6 * swing;
    } else if (state === 'SKILL_FWD') {
      const swing = Math.sin(p * Math.PI);
      armFrontAng = 1.35;
      armBackAng = 1.15;
      armFrontExt = 18 * swing;
      legLAng = 0.55;
      legRAng = -0.5;
    } else if (state === 'SKILL_UP') {
      armFrontAng = -2.2;
      armBackAng = -1.4;
      legRAng = 0.7;
      legLAng = -0.4;
      weaponAngle = -2.1;
    } else if (state === 'SKILL_DOWN') {
      const swing = Math.sin(p * Math.PI);
      armFrontAng = 0.9 + swing * 0.9;
      armBackAng = 0.7 + swing * 0.9;
      torsoBob = 8 * swing;
    } else if (state === 'THROW') {
      const swing = Math.sin(p * Math.PI);
      armFrontAng = -1.3 + swing * 2.4;
      armBackAng = -0.8;
    }

    const hipY = -34 + torsoBob;
    const shoulderY = -66 + torsoBob;
    const headY = -80 + torsoBob;

    // Carrying heavy crate overrides arms overhead
    const carryingCrate = f.weapon && WEAPON_SPECS[f.weapon.type].isHeavy;
    if (carryingCrate) {
      armFrontAng = -2.45;
      armBackAng = -2.65;
    }

    // 1. Back Leg
    this.drawLimb(ctx, -5, hipY, legLAng, 18, 17, 10, secondary, outline, accent);

    // 2. Back Arm
    this.drawLimb(ctx, -6, shoulderY, armBackAng, 14, 14, 8.5, skin, outline, primary);

    // 3. Flowing Headband / Scarf Tail (iconic LF2 anime motion!)
    if (!tintOverride) {
      ctx.strokeStyle = primary;
      ctx.lineWidth = 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-6, headY - 2);
      const wave1 = Math.sin(t * 10) * 6;
      const wave2 = Math.cos(t * 12) * 8;
      ctx.quadraticCurveTo(-22, headY + 4 + wave1, -34, headY + 12 + wave2);
      ctx.stroke();
    }

    // 4. Torso (Modern arcade athletic jacket / gi with diagonal sash)
    const torsoW = f.fighterId === 'titan' ? 30 : 23;
    ctx.fillStyle = secondary;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-torsoW * 0.55, shoulderY - 2);
    ctx.lineTo(torsoW * 0.58, shoulderY - 2);
    ctx.lineTo(torsoW * 0.44, hipY + 3);
    ctx.lineTo(-torsoW * 0.46, hipY + 3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Primary color chest plate / martial gi lapels
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(-torsoW * 0.45, shoulderY);
    ctx.lineTo(torsoW * 0.48, shoulderY);
    ctx.lineTo(torsoW * 0.25, hipY - 4);
    ctx.lineTo(-torsoW * 0.28, hipY - 4);
    ctx.closePath();
    ctx.fill();

    // Belt accent
    ctx.fillStyle = accent;
    ctx.fillRect(-torsoW * 0.46, hipY - 5, torsoW * 0.92, 5.5);

    // 5. Front Leg
    this.drawLimb(ctx, 5, hipY, legRAng, 18, 17, 10.5, secondary, outline, primary);

    // 6. Head & Expressive Spiky Arcade Hair
    ctx.fillStyle = skin;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(1, headY, 12.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Sharp focused eye
    if (!tintOverride) {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(5.5, headY - 2.5, 4.5, 2.8);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(7.5, headY - 2, 1.8, 1.5);
    }

    // Stylized Xianxia cultivator hair + topknot jade crown (束发玉冠)
    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.arc(0, headY - 3, 13, Math.PI * 0.92, Math.PI * 2.08);
    ctx.lineTo(13, headY - 9);
    ctx.lineTo(5, headY - 16);
    ctx.lineTo(-4, headY - 19);
    ctx.lineTo(-12, headY - 14);
    ctx.lineTo(-15, headY - 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Topknot & hairpin crown
    if (!tintOverride) {
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.arc(-2, headY - 18, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = accent;
      ctx.fillRect(-6, headY - 17, 8, 3.2);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-12, headY - 18);
      ctx.lineTo(9, headY - 15);
      ctx.stroke();
    }

    // Martial silk forehead ribbon
    ctx.fillStyle = primary;
    ctx.fillRect(-11, headY - 8.5, 23, 3.6);

    // 7. Front Arm + Held Weapon
    const handPos = this.drawLimb(
      ctx,
      6,
      shoulderY,
      armFrontAng,
      14 + armFrontExt * 0.45,
      14 + armFrontExt * 0.55,
      9,
      skin,
      outline,
      accent
    );

    if (f.weapon && !tintOverride) {
      if (carryingCrate) {
        this.drawWeaponGraphic(ctx, f.weapon.type, 2, headY - 30, 0, 1.05);
      } else {
        this.drawWeaponGraphic(ctx, f.weapon.type, handPos.x, handPos.y, weaponAngle, 1.0);
      }
    }

    ctx.restore();
  }

  private drawLimb(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    upperLen: number,
    lowerLen: number,
    width: number,
    fill: string,
    outline: string,
    cuffColor: string
  ): { x: number; y: number } {
    const kneeX = x + Math.sin(angle) * upperLen;
    const kneeY = y + Math.cos(angle) * upperLen;
    const bend = angle > 0 ? -0.22 : 0.25;
    const endX = kneeX + Math.sin(angle + bend) * lowerLen;
    const endY = kneeY + Math.cos(angle + bend) * lowerLen;

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Dark outline pass
    ctx.strokeStyle = outline;
    ctx.lineWidth = width + 4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(kneeX, kneeY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Inner fill pass
    ctx.strokeStyle = fill;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(kneeX, kneeY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Wrist/boot wrap accent
    ctx.fillStyle = cuffColor;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(endX, endY, width * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    return { x: endX, y: endY };
  }

  private drawArenaItem(ctx: CanvasRenderingContext2D, it: ArenaItem, groundY: number): void {
    const spec = WEAPON_SPECS[it.type];
    const screenY = it.z - it.y - (it.state === 'GROUNDED' ? 10 : 0);

    ctx.save();
    // Subtle ground glow ring for grounded pickable props (including props resting on the Grand Stage!)
    if (it.state === 'GROUNDED' && Math.abs(it.y - groundY) < 8) {
      const pulse = 0.4 + Math.sin(performance.now() * 0.006) * 0.25;
      ctx.strokeStyle = spec.accent;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(it.x, it.z - groundY + 2, 26, 9, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    this.drawWeaponGraphic(ctx, it.type, it.x, screenY, it.rotation, 1.05);
    ctx.restore();
  }

  private drawWeaponGraphic(
    ctx: CanvasRenderingContext2D,
    type: WeaponType,
    x: number,
    y: number,
    rot: number,
    scale: number
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(scale, scale);

    if (type === 'broadsword') {
      // 青冥灵剑 (Classical Xianxia Jian with jade tassel)
      ctx.fillStyle = '#78350F';
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 2;
      ctx.fillRect(-11, -2.5, 13, 5);
      ctx.strokeRect(-11, -2.5, 13, 5);
      // Crimson sword tassel
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(-21, 5);
      ctx.stroke();
      // Golden lotus guard
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(2, -10);
      ctx.lineTo(8, -6);
      ctx.lineTo(8, 6);
      ctx.lineTo(2, 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Luminous double-edged jade-steel Jian blade
      ctx.fillStyle = '#E0F2FE';
      ctx.beginPath();
      ctx.moveTo(7, -4.5);
      ctx.lineTo(54, -4);
      ctx.lineTo(66, 0);
      ctx.lineTo(54, 4);
      ctx.lineTo(7, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#38BDF8';
      ctx.fillRect(10, -1.2, 44, 2.4);
    } else if (type === 'bat') {
      // 降魔金刚杵 (Gilded Vajra Cudgel)
      ctx.fillStyle = '#92400E';
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 2.2;
      ctx.fillRect(-8, -3.5, 44, 7);
      ctx.strokeRect(-8, -3.5, 44, 7);
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      ctx.moveTo(34, -8);
      ctx.lineTo(54, -4);
      ctx.lineTo(60, 0);
      ctx.lineTo(54, 4);
      ctx.lineTo(34, 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FEF08A';
      ctx.fillRect(36, -2.5, 14, 5);
    } else if (type === 'boomerang') {
      // 八卦乾坤圈 (Spinning Golden-Jade Chakram Ring)
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(0, 0, 16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (type === 'crate') {
      // 太古镇魔鼎 (Ancient Bronze Tripod Cauldron)
      ctx.fillStyle = '#475569';
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 2.5;
      // Cauldron belly
      ctx.beginPath();
      ctx.roundRect(-20, -14, 40, 26, 8);
      ctx.fill();
      ctx.stroke();
      // Twin upright handles & legs
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(-19, -22, 6, 10);
      ctx.strokeRect(-19, -22, 6, 10);
      ctx.fillRect(13, -22, 6, 10);
      ctx.strokeRect(13, -22, 6, 10);
      ctx.fillRect(-15, 12, 7, 10);
      ctx.strokeRect(-15, 12, 7, 10);
      ctx.fillRect(8, 12, 7, 10);
      ctx.strokeRect(8, 12, 7, 10);
      // Rune band
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(-14, -8, 28, 12);
    } else if (type === 'hp_potion' || type === 'mp_potion') {
      // 九转回春丹 / 聚灵真气丹 (Classical Xianxia Elixir Gourd 葫芦丹瓶)
      const bodyColor = type === 'hp_potion' ? '#DC2626' : '#0284C7';
      const glowColor = type === 'hp_potion' ? '#FCA5A5' : '#BAE6FD';
      ctx.fillStyle = bodyColor;
      ctx.strokeStyle = '#090D14';
      ctx.lineWidth = 2;
      // Lower bulb
      ctx.beginPath();
      ctx.arc(0, 5, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Upper bulb
      ctx.beginPath();
      ctx.arc(0, -8, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Golden waist ribbon & stopper
      ctx.fillStyle = '#F59E0B';
      ctx.fillRect(-6, -3, 12, 3.5);
      ctx.fillRect(-4, -18, 8, 4.5);
      ctx.strokeRect(-4, -18, 8, 4.5);
      // Specular gleam
      ctx.fillStyle = glowColor;
      ctx.beginPath();
      ctx.arc(-4, 4, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawBuffDrop(
    ctx: CanvasRenderingContext2D,
    b: BuffDrop,
    groundY: number,
    nowSec: number
  ): void {
    const spec = BUFF_SPECS[b.type];
    const altitude = Math.max(0, b.y - groundY);
    const pulse = 0.5 + 0.5 * Math.sin(nowSec * 6.5 + b.x * 0.02);
    const bob = altitude < 4 ? Math.sin(nowSec * 5.2 + b.z * 0.04) * 5 : 0;
    const screenY = b.z - b.y - 22 + bob;

    ctx.save();

    // Sky descent light pillar while falling so players spot newly dropped Buffs immediately
    if (altitude > 16) {
      const beam = ctx.createLinearGradient(b.x, screenY - 120, b.x, b.z - groundY + 4);
      beam.addColorStop(0, 'rgba(255,255,255,0)');
      beam.addColorStop(1, `${spec.color}55`);
      ctx.fillStyle = beam;
      ctx.fillRect(b.x - 16, screenY - 120, 32, b.z - groundY + 4 - (screenY - 120));
    }

    // Pulsing floor pickup beacon ring (touch to claim!)
    ctx.strokeStyle = spec.color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(
      b.x,
      b.z - groundY + 2,
      24 + pulse * 6,
      8.5 + pulse * 2,
      0,
      0,
      Math.PI * 2
    );
    ctx.stroke();

    // Outer halo glow around floating Buff crystal
    const orbGlow = ctx.createRadialGradient(b.x, screenY, 3, b.x, screenY, 26);
    orbGlow.addColorStop(0, '#FFFFFF');
    orbGlow.addColorStop(0.42, `${spec.color}CC`);
    orbGlow.addColorStop(1, `${spec.color}00`);
    ctx.fillStyle = orbGlow;
    ctx.beginPath();
    ctx.arc(b.x, screenY, 26, 0, Math.PI * 2);
    ctx.fill();

    // Crisp faceted diamond Buff crystal
    ctx.fillStyle = spec.color;
    ctx.strokeStyle = '#090D14';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(b.x, screenY - 15);
    ctx.lineTo(b.x + 13, screenY);
    ctx.lineTo(b.x, screenY + 15);
    ctx.lineTo(b.x - 13, screenY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner bright core highlight
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(b.x, screenY - 7);
    ctx.lineTo(b.x + 5, screenY);
    ctx.lineTo(b.x, screenY + 7);
    ctx.lineTo(b.x - 5, screenY);
    ctx.closePath();
    ctx.fill();

    // Bold readable Chinese Buff title above orb
    ctx.font = '800 12px "Noto Sans SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#090D14';
    ctx.strokeText(spec.name, b.x, screenY - 21);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(spec.name, b.x, screenY - 21);

    ctx.restore();
  }

  private drawProjectile(ctx: CanvasRenderingContext2D, p: Projectile): void {
    const sy = p.z - p.y;
    ctx.save();
    ctx.translate(p.x, sy);

    // Golden-white radiant halo for reflected / absorbed rebound projectiles!
    if (p.reflected) {
      const rHalo = p.radius * 1.65;
      const reflGrad = ctx.createRadialGradient(0, 0, 4, 0, 0, rHalo);
      reflGrad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      reflGrad.addColorStop(0.48, 'rgba(250, 204, 21, 0.62)');
      reflGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = reflGrad;
      ctx.beginPath();
      ctx.arc(0, 0, rHalo, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, p.radius * 1.15, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.homing) {
      // Subtle jade-gold tracking ring for auto-homing Xianxia spells
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.55)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, p.radius * 1.05, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (p.kind === 'fireball') {
      const dir = Math.sign(p.vx || 1);
      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, p.radius * 1.25);
      grad.addColorStop(0, '#FEF08A');
      grad.addColorStop(0.5, '#F97316');
      grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(-dir * 10, 0, p.radius * 1.45, p.radius * 0.95, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(dir * 6, 0, p.radius * 0.42, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'ice_shard') {
      // 玄霜灵飞剑 (Luminous Xianxia Flying Ice Sword)
      const dir = Math.sign(p.vx || 1);
      const pitch = Math.atan2(-(p.vy || 0), Math.abs(p.vx || 1));
      ctx.scale(dir, 1);
      ctx.rotate(pitch);
      // Sword aura trail
      const trail = ctx.createLinearGradient(-44, 0, 28, 0);
      trail.addColorStop(0, 'rgba(56, 189, 248, 0)');
      trail.addColorStop(1, 'rgba(186, 230, 253, 0.72)');
      ctx.fillStyle = trail;
      ctx.fillRect(-44, -5, 72, 10);

      ctx.fillStyle = '#38BDF8';
      ctx.strokeStyle = '#E0F2FE';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(34, 0);
      ctx.lineTo(14, -7);
      ctx.lineTo(-20, -4);
      ctx.lineTo(-26, 0);
      ctx.lineTo(-20, 4);
      ctx.lineTo(14, 7);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Sword guard
      ctx.fillStyle = '#FDE047';
      ctx.fillRect(-20, -9, 4, 18);
    } else if (p.kind === 'wind_slash') {
      const dir = Math.sign(p.vx || 1);
      ctx.scale(dir, 1);
      ctx.strokeStyle = '#34D399';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(-12, 0, 38, -1.1, 1.1);
      ctx.stroke();
      ctx.strokeStyle = '#ECFDF5';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(-10, 0, 38, -0.95, 0.95);
      ctx.stroke();
    } else if (p.kind === 'ice_pillar') {
      const alpha = Math.min(1, p.life / 0.2);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#0EA5E9';
      ctx.strokeStyle = '#E0F2FE';
      ctx.lineWidth = 2.5;
      // Jagged ice crystal spikes erupting from ground / cloud
      const spikes = [
        { ox: -24, h: 72, w: 18 },
        { ox: 0, h: 112, w: 26 },
        { ox: 26, h: 66, w: 18 },
      ];
      for (const s of spikes) {
        ctx.beginPath();
        ctx.moveTo(s.ox - s.w / 2, 0);
        ctx.lineTo(s.ox, -s.h);
        ctx.lineTo(s.ox + s.w / 2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    } else if (p.kind === 'thunder_bolt') {
      // 九霄神雷 (Celestial Sky Thunderbolt plunging from the heavens!)
      const alpha = Math.min(1, (p.life / Math.max(0.05, p.maxLife)) * 1.45);
      ctx.globalAlpha = alpha;

      // Outer golden-amber radiance pillar
      const pillarGrad = ctx.createLinearGradient(0, -480, 0, 16);
      pillarGrad.addColorStop(0, 'rgba(250, 204, 21, 0)');
      pillarGrad.addColorStop(0.3, 'rgba(250, 204, 21, 0.42)');
      pillarGrad.addColorStop(1, 'rgba(254, 249, 195, 0.72)');
      ctx.fillStyle = pillarGrad;
      ctx.fillRect(-34, -480, 68, 496);

      // Jagged core lightning bolt
      const seed = Math.floor(performance.now() / 45);
      const zig = (k: number) => Math.sin(seed * 2.7 + k * 4.3) * 18;
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -460);
      for (let i = 1; i <= 7; i++) {
        ctx.lineTo(i === 7 ? 0 : zig(i), -460 + i * 66);
      }
      ctx.stroke();

      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4;
      ctx.stroke();

      // Ground / air Daoist thunder impact talisman ring
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, 2, p.radius * 0.9, p.radius * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'celestial_beam') {
      // 诛仙神光炮 (Giant Piercing Golden-White Celestial Laser Lance!)
      const ang = Math.atan2(-(p.vy || 0), p.vx || 1);
      ctx.rotate(ang);
      ctx.globalCompositeOperation = 'lighter';

      // Long incandescent outer beam envelope
      const beamGrad = ctx.createLinearGradient(-150, 0, 70, 0);
      beamGrad.addColorStop(0, 'rgba(245, 158, 11, 0)');
      beamGrad.addColorStop(0.55, 'rgba(250, 204, 21, 0.85)');
      beamGrad.addColorStop(1, 'rgba(255, 255, 255, 1)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.ellipse(-28, 0, 128, 28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Blinding white inner laser core
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.ellipse(-10, 0, 96, 12, 0, 0, Math.PI * 2);
      ctx.fill();

      // Shock rings around beam tip
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(26, 0, 10, 32, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (p.kind === 'meteor') {
      // 九天星陨 (Blazing Celestial Fireball Meteor plunging diagonally!)
      const ang = Math.atan2(-(p.vy || -1), p.vx || 1);
      ctx.rotate(ang);

      // Fiery comet tail
      const tailGrad = ctx.createLinearGradient(-110, 0, 24, 0);
      tailGrad.addColorStop(0, 'rgba(239, 68, 68, 0)');
      tailGrad.addColorStop(0.55, 'rgba(249, 115, 22, 0.82)');
      tailGrad.addColorStop(1, 'rgba(254, 240, 138, 1)');
      ctx.fillStyle = tailGrad;
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(-105, -26);
      ctx.lineTo(-82, 0);
      ctx.lineTo(-105, 26);
      ctx.closePath();
      ctx.fill();

      // Molten rock core
      ctx.fillStyle = '#7C2D12';
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(6, 0, 9, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.kind === 'chakram') {
      // 八卦乾坤圈 (Spinning luminous cyan-gold Bagua Chakram ring!)
      const spin = performance.now() * 0.022;
      ctx.rotate(spin);
      const r = Math.max(18, p.radius * 0.65);

      ctx.strokeStyle = '#06B6D4';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      ctx.stroke();

      // 4 blazing Bagua blades around perimeter
      ctx.fillStyle = '#FFFFFF';
      for (let k = 0; k < 4; k++) {
        ctx.rotate(Math.PI * 0.5);
        ctx.beginPath();
        ctx.moveTo(r + 8, 0);
        ctx.lineTo(r - 4, -5);
        ctx.lineTo(r - 4, 5);
        ctx.closePath();
        ctx.fill();
      }
    } else if (p.kind === 'thunder_orb') {
      // 降魔雷印波 (Crackling golden thunder sphere with live lightning arcs!)
      const r = Math.max(16, p.radius * 0.72);
      const grad = ctx.createRadialGradient(0, 0, 3, 0, 0, r * 1.45);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(0.42, '#FDE047');
      grad.addColorStop(0.75, '#F59E0B');
      grad.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      const seed = Math.floor(performance.now() / 55);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.2;
      for (let a = 0; a < 3; a++) {
        const ang = seed * 1.9 + a * 2.1;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r * 0.3, Math.sin(ang) * r * 0.3);
        ctx.lineTo(Math.cos(ang + 0.4) * r * 0.85, Math.sin(ang + 0.4) * r * 0.85);
        ctx.lineTo(Math.cos(ang + 0.15) * r * 1.3, Math.sin(ang + 0.15) * r * 1.3);
        ctx.stroke();
      }
    } else if (p.kind === 'cauldron_bomb') {
      // 镇魔赤焰炮 (Molten bronze cauldron blast orb wrapped in crimson-gold flame!)
      const r = Math.max(18, p.radius * 0.72);
      const spin = performance.now() * 0.012;
      ctx.rotate(spin);

      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, r * 1.55);
      glow.addColorStop(0, '#FEF08A');
      glow.addColorStop(0.5, 'rgba(234, 88, 12, 0.85)');
      glow.addColorStop(1, 'rgba(234, 88, 12, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.55, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#7C2D12';
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Golden bronze rune band
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, 0);
      ctx.lineTo(r * 0.72, 0);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawVortexes(ctx: CanvasRenderingContext2D, engine: CombatEngine, nowSec: number): void {
    for (const v of engine.vortexes) {
      const sy = v.z - v.y;
      const ratio = Math.max(0, Math.min(1, v.life / Math.max(0.01, v.maxLife)));
      const pulse = 0.85 + 0.15 * Math.sin(nowSec * 16);
      const r = v.radius * (0.48 + (1 - ratio) * 0.22) * pulse;

      ctx.save();
      ctx.translate(v.x, sy);

      // Outer gravitational pull distortion ring
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.arc(0, 0, v.radius * 0.65, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Swirling purple-gold nebula glow
      ctx.globalCompositeOperation = 'lighter';
      const grad = ctx.createRadialGradient(0, 0, 8, 0, 0, r);
      grad.addColorStop(0, 'rgba(254, 240, 138, 0.9)');
      grad.addColorStop(0.38, 'rgba(168, 85, 247, 0.72)');
      grad.addColorStop(1, 'rgba(88, 28, 135, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();

      // Rotating spiral arms
      ctx.rotate(nowSec * 6.5);
      ctx.strokeStyle = '#E9D5FF';
      ctx.lineWidth = 3;
      for (let k = 0; k < 4; k++) {
        ctx.rotate(Math.PI * 0.5);
        ctx.beginPath();
        ctx.arc(14, 0, r * 0.52, 0, Math.PI * 0.85);
        ctx.stroke();
      }

      // Dark event horizon singularity core
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#090714';
      ctx.strokeStyle = '#FDE047';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    }
  }

  private drawSkyHazards(ctx: CanvasRenderingContext2D, engine: CombatEngine, nowSec: number): void {
    for (const h of engine.skyHazards) {
      const sy = h.z - h.y;
      const progress = 1 - Math.max(0, Math.min(1, h.timer / Math.max(0.01, h.maxTimer)));
      const flash = 0.55 + 0.45 * Math.sin(nowSec * 22);

      ctx.save();
      ctx.translate(h.x, sy);

      // Telegraphed golden Daoist thunder strike zone
      ctx.fillStyle = `rgba(250, 204, 21, ${0.12 + progress * 0.24})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, h.radius, h.radius * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();

      // Outer danger ring
      ctx.strokeStyle = `rgba(254, 240, 138, ${0.65 + flash * 0.35})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(0, 0, h.radius, h.radius * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Shrinking countdown inner ring
      const innerR = Math.max(8, h.radius * (1 - progress));
      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, innerR, innerR * 0.34, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Vertical sky beam precursor
      const beamGrad = ctx.createLinearGradient(0, -340, 0, 0);
      beamGrad.addColorStop(0, 'rgba(250, 204, 21, 0)');
      beamGrad.addColorStop(1, `rgba(250, 204, 21, ${0.12 + progress * 0.3})`);
      ctx.fillStyle = beamGrad;
      ctx.fillRect(-16, -340, 32, 340);

      ctx.font = '800 13px "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#090D14';
      ctx.strokeText('⚡ 天劫落雷', 0, -24);
      ctx.fillStyle = '#FEF08A';
      ctx.fillText('⚡ 天劫落雷', 0, -24);

      ctx.restore();
    }
  }

  private drawSlashArcs(ctx: CanvasRenderingContext2D, engine: CombatEngine): void {
    for (const s of engine.slashArcs) {
      const alpha = s.life / s.maxLife;
      ctx.save();
      ctx.translate(s.x, s.z - s.y);
      ctx.scale(s.facing, 1);
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.thickness * alpha;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 0, s.radius, s.startAngle, s.endAngle);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D, engine: CombatEngine): void {
    for (const pt of engine.particles) {
      const sy = pt.z - pt.y;
      ctx.save();
      ctx.globalAlpha = pt.alpha;

      // Additive bloom for luminous Xianxia spell particles (keep dust & solid debris opaque!)
      if (pt.kind !== 'dust' && pt.kind !== 'debris') {
        ctx.globalCompositeOperation = 'lighter';
      }

      if (pt.kind === 'ring') {
        const progress = 1 - pt.life / pt.maxLife;
        const r = pt.size * (0.28 + progress * 0.96);
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = Math.max(2, 8 * (1 - progress));
        ctx.beginPath();
        ctx.arc(pt.x, sy, r, 0, Math.PI * 2);
        ctx.stroke();

        // Crisp inner incandescent shockwave highlight
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = Math.max(1, 2.6 * (1 - progress));
        ctx.beginPath();
        ctx.arc(pt.x, sy, r * 0.92, 0, Math.PI * 2);
        ctx.stroke();
      } else if (pt.kind === 'plus') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(pt.x - pt.size, sy);
        ctx.lineTo(pt.x + pt.size, sy);
        ctx.moveTo(pt.x, sy - pt.size);
        ctx.lineTo(pt.x, sy + pt.size);
        ctx.stroke();
      } else if (pt.kind === 'spark') {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = pt.size * 0.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pt.x, sy);
        ctx.lineTo(pt.x - pt.vx * 0.036, sy + pt.vy * 0.036);
        ctx.stroke();
      } else if (pt.kind === 'flame') {
        const rad = pt.size * (0.55 + pt.alpha * 0.75);
        const fGrad = ctx.createRadialGradient(pt.x, sy, 1, pt.x, sy, rad);
        fGrad.addColorStop(0, '#FFFFFF');
        fGrad.addColorStop(0.38, pt.color);
        fGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = fGrad;
        ctx.beginPath();
        ctx.arc(pt.x, sy, rad, 0, Math.PI * 2);
        ctx.fill();
      } else if (pt.kind === 'petal') {
        // Luminous Fire Lotus Petal / Jade Spirit Leaf
        ctx.translate(pt.x, sy);
        ctx.rotate(pt.rot ?? Math.atan2(-pt.vy, pt.vx));
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.moveTo(pt.size * 1.2, 0);
        ctx.quadraticCurveTo(0, -pt.size * 0.75, -pt.size * 1.1, 0);
        ctx.quadraticCurveTo(0, pt.size * 0.75, pt.size * 1.2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.ellipse(pt.size * 0.2, 0, pt.size * 0.45, pt.size * 0.16, 0, 0, Math.PI * 2);
        ctx.fill();
      } else if (pt.kind === 'shard') {
        // Faceted Glacial Ice Diamond Shard
        ctx.translate(pt.x, sy);
        ctx.rotate(pt.rot ?? Math.atan2(-pt.vy, pt.vx));
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.moveTo(pt.size * 1.35, 0);
        ctx.lineTo(0, -pt.size * 0.55);
        ctx.lineTo(-pt.size * 1.1, 0);
        ctx.lineTo(0, pt.size * 0.55);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (pt.kind === 'sword_mote') {
        // Mini Flying Spirit Sword Qi Streak aligned to velocity
        const ang = Math.atan2(-pt.vy, pt.vx);
        ctx.translate(pt.x, sy);
        ctx.rotate(ang);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.moveTo(pt.size * 2.1, 0);
        ctx.lineTo(0, -pt.size * 0.34);
        ctx.lineTo(-pt.size * 1.5, 0);
        ctx.lineTo(0, pt.size * 0.34);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(-pt.size * 0.7, -1.1, pt.size * 2.2, 2.2);
      } else if (pt.kind === 'rune') {
        // Spinning Daoist Talisman Seal Slip (符箓灵印)
        ctx.translate(pt.x, sy);
        ctx.rotate(pt.rot ?? 0);
        const rw = pt.size * 0.85;
        const rh = pt.size * 1.45;
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 1.8;
        ctx.strokeRect(-rw * 0.5, -rh * 0.5, rw, rh);
        // Inner golden calligraphy stroke
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, -rh * 0.34);
        ctx.lineTo(rw * 0.22, -rh * 0.08);
        ctx.lineTo(-rw * 0.22, rh * 0.08);
        ctx.lineTo(0, rh * 0.34);
        ctx.stroke();
      } else if (pt.kind === 'bolt_arc') {
        // Crackling Celestial Lightning Filament
        const len = pt.size * 2.2;
        const ang = pt.rot ?? Math.atan2(-pt.vy, pt.vx);
        ctx.translate(pt.x, sy);
        ctx.rotate(ang);
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-len * 0.5, 0);
        ctx.lineTo(-len * 0.15, -pt.size * 0.55);
        ctx.lineTo(len * 0.18, pt.size * 0.5);
        ctx.lineTo(len * 0.55, 0);
        ctx.stroke();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else if (pt.kind === 'debris') {
        // Tumbling solid stone / timber / jade wreckage chunk
        ctx.translate(pt.x, sy);
        ctx.rotate(pt.rot ?? 0);
        const w = pt.size * 1.35;
        const h = pt.size * 0.85;
        ctx.fillStyle = pt.color;
        ctx.strokeStyle = '#090D14';
        ctx.lineWidth = 1.6;
        ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
        ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.fillRect(-w * 0.5 + 1, -h * 0.5 + 1, w - 2, h * 0.35);
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, sy, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawSpellScreenEffect(ctx: CanvasRenderingContext2D, engine: CombatEngine): void {
    const fx = engine.spellScreenFx;
    if (!fx) return;

    const elapsed = fx.maxLife - fx.life;
    const progress = Math.max(0, Math.min(1, elapsed / Math.max(0.01, fx.maxLife)));
    const fadeOut = Math.max(0, Math.min(1, fx.life / Math.max(0.14, fx.maxLife * 0.55)));

    // Project caster/spell world position into current viewport coordinates
    const sx = Math.max(120, Math.min(ARENA_WIDTH - 120, fx.originX - engine.cameraX));
    const sy = Math.max(110, Math.min(ARENA_HEIGHT - 110, fx.originZ - fx.originY + engine.cameraY));

    ctx.save();

    // 1. Atmospheric Sky Darken + Elemental Radial Vignette (makes Xianxia VFX pop dramatically!)
    const dimAlpha = 0.28 * fx.intensity * fadeOut;
    const envGrad = ctx.createRadialGradient(sx, sy, 60, sx, sy, ARENA_WIDTH * 0.78);
    envGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    envGrad.addColorStop(0.55, `rgba(6, 10, 20, ${dimAlpha * 0.55})`);
    envGrad.addColorStop(1, `rgba(6, 10, 20, ${dimAlpha})`);
    ctx.fillStyle = envGrad;
    ctx.fillRect(-30, -30, ARENA_WIDTH + 60, ARENA_HEIGHT + 60);

    // Elemental colored rim aura around viewport perimeter
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const rimGrad = ctx.createRadialGradient(
      ARENA_WIDTH * 0.5,
      ARENA_HEIGHT * 0.5,
      ARENA_WIDTH * 0.32,
      ARENA_WIDTH * 0.5,
      ARENA_HEIGHT * 0.5,
      ARENA_WIDTH * 0.68
    );
    rimGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    rimGrad.addColorStop(1, fx.primaryColor);
    ctx.globalAlpha = 0.26 * fx.intensity * fadeOut;
    ctx.fillStyle = rimGrad;
    ctx.fillRect(-30, -30, ARENA_WIDTH + 60, ARENA_HEIGHT + 60);

    // 2. Dynamic Radial Anime Speed Lines converging onto the spell focal point!
    const lineCount = fx.intensity >= 1.0 ? 34 : 22;
    ctx.globalAlpha = 0.42 * fx.intensity * fadeOut;
    for (let i = 0; i < lineCount; i++) {
      const ang = (i / lineCount) * Math.PI * 2 + progress * 0.35;
      const innerR = 135 + ((i * 53) % 95) + progress * 85;
      const outerR = ARENA_WIDTH * 0.92;
      const spread = i % 3 === 0 ? 0.022 : 0.011;
      ctx.fillStyle = i % 2 === 0 ? fx.accentColor : fx.primaryColor;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(ang) * innerR, sy + Math.sin(ang) * innerR);
      ctx.lineTo(sx + Math.cos(ang - spread) * outerR, sy + Math.sin(ang - spread) * outerR);
      ctx.lineTo(sx + Math.cos(ang + spread) * outerR, sy + Math.sin(ang + spread) * outerR);
      ctx.closePath();
      ctx.fill();
    }

    // 3. Giant Rotating Eight-Trigram Daoist Magic Array (虚空八卦仙阵)
    const arrayR = (105 + progress * 155) * Math.min(1.25, fx.intensity);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(elapsed * 2.1);
    ctx.globalAlpha = 0.56 * fadeOut;
    ctx.strokeStyle = fx.accentColor;
    ctx.lineWidth = 2.6;

    // Outer circle + octagonal Bagua frame
    ctx.beginPath();
    ctx.arc(0, 0, arrayR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = fx.primaryColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const px = Math.cos(a) * arrayR * 0.92;
      const py = Math.sin(a) * arrayR * 0.92;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();

    // Inner counter-rotating star / trigram ticks
    ctx.rotate(-elapsed * 4.4);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, arrayR * 0.62, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = fx.accentColor;
      // 3 stacked Daoist trigram bars (八卦爻线)
      for (let b = 0; b < 3; b++) {
        const by = -arrayR * 0.78 + b * 6;
        if ((i + b) % 2 === 0) {
          ctx.fillRect(-10, by, 20, 2.4);
        } else {
          ctx.fillRect(-10, by, 8, 2.4);
          ctx.fillRect(2, by, 8, 2.4);
        }
      }
      ctx.restore();
    }
    ctx.restore();

    // 4. Crisp Expanding Full-Screen Shockwave Ring from Spell Origin
    const waveR = 40 + progress * ARENA_WIDTH * 0.65;
    ctx.globalAlpha = (1 - progress) * 0.65 * fx.intensity;
    ctx.strokeStyle = fx.accentColor;
    ctx.lineWidth = Math.max(2, 12 * (1 - progress));
    ctx.beginPath();
    ctx.arc(sx, sy, waveR, 0, Math.PI * 2);
    ctx.stroke();

    // 5. Brief High-Contrast Time-Freeze Impact Flash (triggers right on spell activation!)
    if (elapsed < fx.freezeFlash) {
      const flashAlpha = (1 - elapsed / fx.freezeFlash) * Math.min(0.46, 0.28 * fx.intensity);
      ctx.globalAlpha = flashAlpha;
      const flashGrad = ctx.createRadialGradient(sx, sy, 20, sx, sy, ARENA_WIDTH * 0.72);
      flashGrad.addColorStop(0, '#FFFFFF');
      flashGrad.addColorStop(0.35, fx.accentColor);
      flashGrad.addColorStop(1, fx.primaryColor);
      ctx.fillStyle = flashGrad;
      ctx.fillRect(-30, -30, ARENA_WIDTH + 60, ARENA_HEIGHT + 60);
    }
    ctx.restore(); // Exit additive blending

    // 6. Sleek Diagonal Ink-Gold Calligraphic Spell Banner on Major Xianxia Spells (Non-occluding upper-left cut-in!)
    if (fx.intensity >= 0.85 && fadeOut > 0.05) {
      const slideIn = Math.min(1, elapsed / 0.09);
      const bx = -220 + slideIn * 246;
      const by = 148;
      ctx.save();
      ctx.globalAlpha = fadeOut * 0.94;
      ctx.translate(bx, by);
      ctx.transform(1, -0.05, -0.22, 1, 0, 0);

      // Ink-black brush ribbon with bright elemental border
      const ribGrad = ctx.createLinearGradient(0, 0, 310, 0);
      ribGrad.addColorStop(0, 'rgba(9, 13, 20, 0.92)');
      ribGrad.addColorStop(0.75, 'rgba(15, 23, 42, 0.82)');
      ribGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = ribGrad;
      ctx.fillRect(0, 0, 310, 50);

      ctx.fillStyle = fx.primaryColor;
      ctx.fillRect(0, 0, 7, 50);
      ctx.fillStyle = fx.accentColor;
      ctx.fillRect(0, 0, 240, 2.5);
      ctx.fillRect(0, 47.5, 210, 2);

      // Calligraphic Spell Title
      ctx.font = '900 28px "Noto Serif SC", "Noto Sans SC", serif';
      ctx.textAlign = 'left';
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#090D14';
      ctx.strokeText(fx.skillName, 20, 36);
      ctx.fillStyle = '#FEFCE8';
      ctx.fillText(fx.skillName, 20, 36);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawCallouts(ctx: CanvasRenderingContext2D, engine: CombatEngine): void {
    for (const c of engine.callouts) {
      const alpha = Math.min(1, (c.life / c.maxLife) * 1.6);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${Math.round(24 * c.scale)}px "Noto Serif SC", "Noto Sans SC", serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = 'rgba(9, 13, 20, 0.92)';
      ctx.strokeText(c.text, c.x, c.y);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
      if (c.subtext) {
        ctx.font = `700 15px "Noto Serif SC", "JetBrains Mono", serif`;
        ctx.strokeText(c.subtext, c.x, c.y + 19);
        ctx.fillStyle = '#FEF3C7';
        ctx.fillText(c.subtext, c.x, c.y + 19);
      }
      ctx.restore();
    }
  }
}
