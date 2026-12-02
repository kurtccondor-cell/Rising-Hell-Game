import { useEffect, useRef, useState } from "react";

type Screen = "menu" | "playing" | "paused" | "gameover" | "victory";
type Stats = { time: number; height: number; score: number; stage: string };
type Platform = {
  x: number;
  y: number;
  w: number;
  type: "normal" | "moving" | "collapse";
  originX: number;
  phase: number;
  collapsing: number;
  spikes: boolean;
};
type Rock = { x: number; y: number; vx: number; vy: number; r: number; spin: number };
type Particle = { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number };
type Jet = { x: number; y: number; phase: number };

const W = 960;
const H = 640;
const LEVEL_HEIGHT = 4300;
const stageNames = ["WARNING", "DANGER", "CRITICAL", "HELL MODE"];

class SoundEngine {
  ctx?: AudioContext;
  master?: GainNode;
  drone?: OscillatorNode;
  musicTimer?: number;
  musicStep = 0;
  musicStyle = 0;
  enabled = true;
  volume = 0.65;

  wake() {
    if (!this.enabled) return;
    this.ctx ??= new AudioContext();
    if (this.ctx.state === "suspended") this.ctx.resume();
    if (!this.master) {
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume * 0.22;
      this.master.connect(this.ctx.destination);
      this.drone = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      this.drone.type = "sawtooth";
      this.drone.frequency.value = 43;
      gain.gain.value = 0.06;
      this.drone.connect(gain).connect(this.master);
      this.drone.start();
    }
    if (!this.musicTimer) this.startMusic();
  }

  setEnabled(value: boolean) {
    this.enabled = value;
    if (this.master) this.master.gain.value = value ? this.volume * 0.22 : 0;
    if (value) this.wake();
  }

  setVolume(value: number) {
    this.volume = value;
    if (this.master) this.master.gain.value = this.enabled ? value * 0.22 : 0;
  }

  tone(freq: number, duration: number, type: OscillatorType = "square", strength = 0.12) {
    if (!this.enabled) return;
    this.wake();
    if (!this.ctx || !this.master) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(35, freq * 0.65), this.ctx.currentTime + duration);
    gain.gain.setValueAtTime(strength, this.ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);
    osc.connect(gain).connect(this.master);
    osc.start();
    osc.stop(this.ctx.currentTime + duration);
  }

  jump() { this.tone(280, 0.12, "square", 0.16); }
  dash() { this.tone(130, 0.2, "sawtooth", 0.18); }
  land() { this.tone(75, 0.08, "triangle", 0.1); }
  alarm() { this.tone(620, 0.16, "square", 0.1); }
  death() { this.tone(180, 0.85, "sawtooth", 0.25); }
  win() {
    this.tone(440, 0.25, "sine", 0.16);
    setTimeout(() => this.tone(660, 0.38, "sine", 0.16), 180);
  }

  setMap(style: number) {
    this.musicStyle = ((style % 4) + 4) % 4;
    this.musicStep = 0;
    if (this.drone && this.ctx) {
      const roots = [43, 49, 37, 55];
      this.drone.frequency.exponentialRampToValueAtTime(roots[this.musicStyle], this.ctx.currentTime + 0.6);
    }
  }

  startMusic() {
    const patterns = [
      { notes: [82, 0, 98, 82, 123, 0, 98, 73], speed: 390, wave: "triangle" as OscillatorType },
      { notes: [65, 78, 0, 65, 87, 78, 58, 0], speed: 470, wave: "sine" as OscillatorType },
      { notes: [110, 110, 0, 147, 110, 165, 147, 0], speed: 310, wave: "square" as OscillatorType },
      { notes: [98, 130, 147, 98, 174, 147, 130, 196], speed: 245, wave: "sawtooth" as OscillatorType },
    ];
    const schedule = () => {
      if (this.musicTimer) window.clearInterval(this.musicTimer);
      const pattern = patterns[this.musicStyle];
      this.musicTimer = window.setInterval(() => {
        if (!this.enabled) return;
        const activePattern = patterns[this.musicStyle];
        const note = activePattern.notes[this.musicStep % activePattern.notes.length];
        if (note) this.tone(note, activePattern.speed / 1000 * 0.7, activePattern.wave, 0.035);
        if (this.musicStep % 4 === 0) this.tone(note ? note / 2 : 48, 0.08, "square", 0.025);
        this.musicStep++;
        if (activePattern.speed !== pattern.speed) schedule();
      }, pattern.speed);
    };
    schedule();
  }

  dispose() {
    if (this.musicTimer) window.clearInterval(this.musicTimer);
    if (this.ctx) this.ctx.close();
  }
}

function createLevel(level: number, attemptSeed = 0) {
  const platforms: Platform[] = [];
  const jets: Jet[] = [];
  let y = 45;
  let x = W / 2 - 110;
  platforms.push({ x, y, w: 220, type: "normal", originX: x, phase: 0, collapsing: 0, spikes: false });
  const seeded = (n: number) => {
    const value = Math.sin(n * 91.73 + level * 19.19 + attemptSeed * 0.0137) * 43758.5453;
    return value - Math.floor(value);
  };
  for (let i = 1; y < LEVEL_HEIGHT - 160; i++) {
    y += 82 + seeded(i) * 38;
    const width = Math.max(82, 165 - i * 0.8 - level * 4 + seeded(i + 20) * 45);
    x = 55 + seeded(i + 40) * (W - width - 110);
    const roll = seeded(i + 70);
    const type = i > 10 && roll > 0.76 ? "moving" : i > 6 && roll < 0.18 ? "collapse" : "normal";
    const spikes = i > 7 && seeded(i + 100) > 0.76 && width > 105;
    platforms.push({ x, y, w: width, type, originX: x, phase: seeded(i + 3) * 6, collapsing: 0, spikes });
    if (i > 14 && i % 8 === 0) jets.push({ x: x + width * 0.5, y: y + 12, phase: seeded(i + 9) * 6 });
  }
  return { platforms, jets };
}
const press = (code: string, down: boolean) =>
  window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code, cancelable: true }));

const hold = (code: string) => ({
  onPointerDown: (e: { preventDefault(): void }) => { e.preventDefault(); press(code, true); },
  onPointerUp: () => press(code, false),
  onPointerCancel: () => press(code, false),
  onPointerLeave: () => press(code, false),
  onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
});

function TouchControls() {
  useEffect(() => () => {
    ["ArrowLeft", "ArrowRight", "ShiftLeft", "Space"].forEach((c) => press(c, false));
  }, []);
  return (
    <div className="touch-controls">
      <div className="touch-left">
        <button {...hold("ArrowLeft")}>◀</button>
        <button {...hold("ArrowRight")}>▶</button>
      </div>
      <div className="touch-right">
        <button {...hold("ShiftLeft")}>DASH</button>
        <button {...hold("Space")}>JUMP</button>
      </div>
    </div>
  );
}
export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const commandRef = useRef<(command: string) => void>(() => {});
  const [screen, setScreen] = useState<Screen>("menu");
  const screenRef = useRef<Screen>("menu");
  const [stats, setStats] = useState<Stats>({ time: 0, height: 0, score: 0, stage: "WARNING" });
  const [highScore, setHighScore] = useState(() => Number(localStorage.getItem("risingHellHighScore") || 0));
  const [showHow, setShowHow] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [sound, setSound] = useState(() => localStorage.getItem("risingHellSound") !== "false");
  const [volume, setVolume] = useState(() => Number(localStorage.getItem("risingHellVolume") || 65));
  const [level, setLevel] = useState(1);
  const launchNextLevelRef = useRef(false);

  const changeScreen = (next: Screen) => {
    screenRef.current = next;
    setScreen(next);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const audio = new SoundEngine();
    audio.enabled = sound;
    audio.volume = volume / 100;
    const keys = new Set<string>();
    let animation = 0;
    let last = performance.now();
    let startedAt = 0;
    let lastUi = 0;
    let elapsed = 0;
    let camera = 0;
    let lava = -90;
    let shake = 0;
    let mapSector = 0;
    let shiftFlash = 0;
    let rockTimer = 1.8;
    let alarmTimer = 0;
    let attemptSeed = Math.floor(Math.random() * 1_000_000);
    let levelData = createLevel(level, attemptSeed);
    let rocks: Rock[] = [];
    let particles: Particle[] = [];
    const player = { x: W / 2 - 14, y: 47, oldY: 47, w: 28, h: 38, vx: 0, vy: 0, jumps: 0, dash: 0, facing: 1, run: 0 };

    const addParticle = (x: number, y: number, color: string, count: number, force = 100) => {
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        particles.push({
          x, y, vx: Math.cos(angle) * Math.random() * force, vy: Math.sin(angle) * Math.random() * force + 35,
          life: 0.35 + Math.random() * 0.55, max: 0.9, color, size: 2 + Math.random() * 5,
        });
      }
    };

    const reset = () => {
      attemptSeed = Math.floor(Math.random() * 1_000_000);
      levelData = createLevel(level, attemptSeed);
      audio.setMap(attemptSeed);
      rocks = [];
      particles = [];
      Object.assign(player, { x: W / 2 - 14, y: 47, oldY: 47, vx: 0, vy: 0, jumps: 0, dash: 0, facing: 1, run: 0 });
      camera = 0;
      lava = -90;
      elapsed = 0;
      mapSector = 0;
      shiftFlash = 0;
      rockTimer = 2;
      startedAt = performance.now();
      setStats({ time: 0, height: 0, score: 0, stage: "WARNING" });
    };

    const startGame = () => {
      reset();
      audio.wake();
      changeScreen("playing");
    };

    const finish = (won: boolean) => {
      if (screenRef.current !== "playing") return;
      const final = {
        time: elapsed,
        height: Math.max(0, Math.floor(player.y / 10)),
        score: Math.floor(player.y * 3 + elapsed * 40 + (won ? 5000 : 0)),
        stage: stageNames[Math.min(3, Math.floor(elapsed / 28))],
      };
      setStats(final);
      if (final.score > Number(localStorage.getItem("risingHellHighScore") || 0)) {
        localStorage.setItem("risingHellHighScore", String(final.score));
        setHighScore(final.score);
      }
      shake = won ? 8 : 18;
      if (won) audio.win(); else audio.death();
      changeScreen(won ? "victory" : "gameover");
    };

    commandRef.current = (command) => {
      if (command === "play" || command === "restart") startGame();
      if (command === "menu") changeScreen("menu");
      if (command === "pause" && screenRef.current === "playing") changeScreen("paused");
      else if (command === "pause" && screenRef.current === "paused") changeScreen("playing");
    };
    if (launchNextLevelRef.current) {
      launchNextLevelRef.current = false;
      startGame();
    }

    const keyDown = (event: KeyboardEvent) => {
      if (["ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
      keys.add(event.code);
      if (event.code === "Escape") commandRef.current("pause");
      if (screenRef.current === "playing" && event.code === "Space" && player.jumps < 2) {
        player.vy = 520;
        player.jumps++;
        addParticle(player.x + player.w / 2, player.y, "#ff9d28", 7, 80);
        audio.jump();
      }
      if (screenRef.current === "playing" && (event.code === "ShiftLeft" || event.code === "ShiftRight") && player.dash <= 0) {
        player.vx = player.facing * 680;
        player.vy = Math.max(player.vy, 80);
        player.dash = 1.2;
        shake = 5;
        addParticle(player.x + player.w / 2, player.y + 16, "#fff2a6", 14, 160);
        audio.dash();
      }
    };
    const keyUp = (event: KeyboardEvent) => keys.delete(event.code);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);

    const deadlyRect = (x: number, y: number, w: number, h: number) =>
      player.x < x + w && player.x + player.w > x && player.y < y + h && player.y + player.h > y;

    const update = (dt: number) => {
      if (screenRef.current !== "playing") return;
      elapsed = (performance.now() - startedAt) / 1000;
      const stage = Math.min(3, Math.floor(elapsed / 28));
      const currentScore = Math.floor(player.y * 3 + elapsed * 40);
      const nextSector = Math.floor(currentScore / 10000);
      if (nextSector > mapSector) {
        mapSector = nextSector;
        shiftFlash = 2.4;
        shake = 14;
        rocks = [];
        rockTimer = 0.45;

        // Keep nearby footing stable, but rebuild the route and traps ahead.
        levelData.platforms.forEach((platform, index) => {
          if (platform.y < player.y + 320) return;
          platform.w = Math.max(76, platform.w - 8 - mapSector * 3);
          const offset = Math.sin(index * 4.17 + mapSector * 2.3) * (80 + mapSector * 8);
          platform.x = Math.max(48, Math.min(W - platform.w - 48, platform.x + offset));
          platform.originX = platform.x;
          const trapRoll = Math.abs(Math.sin(index * 7.31 + mapSector * 5.7));
          platform.type = trapRoll > 0.72 ? "moving" : trapRoll < 0.2 ? "collapse" : "normal";
          platform.spikes = index > 8 && trapRoll > 0.46 && trapRoll < 0.62;
          platform.collapsing = 0;
        });
        const safeJets = levelData.jets.filter((jet) => jet.y < player.y + 320);
        const changedJets = levelData.platforms
          .filter((platform, index) => platform.y >= player.y + 320 && (index + mapSector * 2) % Math.max(4, 7 - mapSector) === 0)
          .map((platform, index) => ({
            x: platform.x + platform.w * 0.5,
            y: platform.y + 12,
            phase: index * 1.73 + mapSector,
          }));
        levelData.jets = [...safeJets, ...changedJets];
        audio.setMap(attemptSeed + mapSector);
        audio.tone(95, 0.55, "sawtooth", 0.22);
      }
      shiftFlash = Math.max(0, shiftFlash - dt);
      const left = keys.has("KeyA") || keys.has("ArrowLeft");
      const right = keys.has("KeyD") || keys.has("ArrowRight");
      const accel = player.dash > 0.85 ? 0 : 1750;
      if (left) { player.vx -= accel * dt; player.facing = -1; }
      if (right) { player.vx += accel * dt; player.facing = 1; }
      if (!left && !right) player.vx *= Math.pow(0.0008, dt);
      player.vx = Math.max(-420, Math.min(420, player.vx));
      player.oldY = player.y;
      player.vy -= 1160 * dt;
      player.x += player.vx * dt;
      player.y += player.vy * dt;
      player.run += Math.abs(player.vx) * dt * 0.025;
      player.dash = Math.max(0, player.dash - dt);
      if (player.x < 22) { player.x = 22; player.vx = Math.max(0, player.vx); }
      if (player.x + player.w > W - 22) { player.x = W - 22 - player.w; player.vx = Math.min(0, player.vx); }

      for (const platform of levelData.platforms) {
        if (platform.type === "moving") platform.x = platform.originX + Math.sin(elapsed * 1.25 + platform.phase) * 58;
        if (platform.collapsing > 0) {
          platform.collapsing += dt;
          if (platform.collapsing > 0.55) platform.y -= 420 * dt;
        }
        const overlaps = player.x + player.w > platform.x && player.x < platform.x + platform.w;
        if (player.vy <= 0 && overlaps && player.oldY >= platform.y && player.y <= platform.y && platform.collapsing < 0.55) {
          player.y = platform.y;
          player.vy = 0;
          if (player.jumps > 0) audio.land();
          player.jumps = 0;
          if (platform.type === "collapse" && platform.collapsing === 0) platform.collapsing = 0.001;
        }
        if (platform.spikes && deadlyRect(platform.x + platform.w * 0.3, platform.y + 8, platform.w * 0.4, 16)) finish(false);
      }

      for (const jet of levelData.jets) {
        const active = Math.sin(elapsed * 2.1 + jet.phase) > 0.25;
        if (active && deadlyRect(jet.x - 14, jet.y, 28, 115)) finish(false);
      }

      lava += (25 + stage * 9 + elapsed * 0.12 + level * 2) * dt;
      if (player.y <= lava + 5) { finish(false); return; }
      if (player.y - lava < 150) {
        shake = Math.max(shake, 2.5);
        alarmTimer -= dt;
        if (alarmTimer <= 0) { audio.alarm(); alarmTimer = 0.7; }
      }

      rockTimer -= dt;
      if (rockTimer <= 0) {
        const count = stage === 3 && Math.random() > 0.55 ? 2 : 1;
        for (let i = 0; i < count; i++) rocks.push({
          x: 45 + Math.random() * (W - 90), y: camera + H + 70 + Math.random() * 100,
          vx: (Math.random() - 0.5) * 70, vy: -60, r: 12 + Math.random() * 13, spin: Math.random() * 6,
        });
        rockTimer = Math.max(0.55, 2.6 - stage * 0.42 - elapsed * 0.008) * (0.75 + Math.random() * 0.7);
      }
      rocks.forEach((rock) => {
        rock.vy -= 820 * dt;
        rock.x += rock.vx * dt;
        rock.y += rock.vy * dt;
        rock.spin += dt * 4;
        if (deadlyRect(rock.x - rock.r, rock.y - rock.r, rock.r * 2, rock.r * 2)) finish(false);
      });
      rocks = rocks.filter((rock) => rock.y > lava - 80);

      particles.forEach((p) => {
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy -= 95 * dt;
      });
      particles = particles.filter((p) => p.life > 0);
      if (Math.random() < 0.35) particles.push({
        x: Math.random() * W, y: lava + Math.random() * 12, vx: (Math.random() - 0.5) * 35,
        vy: 70 + Math.random() * 170, life: 0.7 + Math.random(), max: 1.7,
        color: Math.random() > 0.4 ? "#ff6a00" : "#ffc247", size: 2 + Math.random() * 6,
      });

      camera += (Math.max(0, player.y - 230) - camera) * Math.min(1, dt * 4);
      if (player.y + player.h >= LEVEL_HEIGHT) { finish(true); return; }
      if (performance.now() - lastUi > 120) {
        setStats({
          time: elapsed, height: Math.max(0, Math.floor(player.y / 10)),
          score: currentScore, stage: stageNames[stage],
        });
        lastUi = performance.now();
      }
    };

    const sy = (worldY: number) => H - (worldY - camera);
    const pixelText = (text: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = "left") => {
      ctx.font = `800 ${size}px "Arial Narrow", sans-serif`;
      ctx.textAlign = align;
      ctx.fillStyle = "#170506";
      ctx.fillText(text, x + 3, y + 3);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    };

    const drawCave = (t: number) => {
      const gradient = ctx.createLinearGradient(0, 0, 0, H);
      const cavePalettes = [
        ["#070609", "#16090b", "#3a0b08"],
        ["#07070b", "#160c19", "#351016"],
        ["#040809", "#101416", "#32200d"],
        ["#090405", "#1d0707", "#4a0805"],
      ];
      const palette = cavePalettes[mapSector % cavePalettes.length];
      gradient.addColorStop(0, palette[0]);
      gradient.addColorStop(0.65, palette[1]);
      gradient.addColorStop(1, palette[2]);
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#100d12";
      for (let i = -2; i < 14; i++) {
        const yy = ((i * 83 + camera * 0.18) % (H + 150)) - 80;
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(35 + Math.sin(i * 4.1) * 18, yy + 26);
        ctx.lineTo(18 + Math.cos(i) * 12, yy + 70);
        ctx.lineTo(0, yy + 94);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(W, yy + 15);
        ctx.lineTo(W - 40 - Math.cos(i * 2.2) * 19, yy + 35);
        ctx.lineTo(W - 17, yy + 85);
        ctx.lineTo(W, yy + 105);
        ctx.fill();
      }
      ctx.globalAlpha = 0.15;
      ctx.fillStyle = "#ff5b18";
      for (let i = 0; i < 18; i++) {
        const x = (i * 173) % W;
        const y = ((i * 97 - t * (8 + i % 3)) % H + H) % H;
        ctx.fillRect(x, y, 2, 2);
      }
      ctx.globalAlpha = 1;
    };

    const drawPlatform = (p: Platform) => {
      const y = sy(p.y);
      ctx.fillStyle = p.type === "collapse" ? "#71342a" : "#352c34";
      ctx.fillRect(Math.round(p.x), Math.round(y), Math.round(p.w), 15);
      ctx.fillStyle = p.type === "moving" ? "#bc582d" : "#704338";
      ctx.fillRect(Math.round(p.x), Math.round(y), Math.round(p.w), 5);
      ctx.fillStyle = "#18151a";
      for (let x = p.x + 9; x < p.x + p.w - 4; x += 24) ctx.fillRect(Math.round(x), Math.round(y + 8), 12, 3);
      if (p.type === "collapse") {
        ctx.strokeStyle = "#e46b32";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x + p.w * 0.35, y + 1);
        ctx.lineTo(p.x + p.w * 0.48, y + 12);
        ctx.lineTo(p.x + p.w * 0.56, y + 4);
        ctx.stroke();
      }
      if (p.spikes) {
        ctx.fillStyle = "#c8b9a2";
        for (let x = p.x + p.w * 0.3; x < p.x + p.w * 0.7; x += 13) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 6, y - 18);
          ctx.lineTo(x + 12, y);
          ctx.fill();
        }
      }
    };

    const drawPlayer = () => {
      const x = Math.round(player.x);
      const y = Math.round(sy(player.y + player.h));
      const bob = player.vy === 0 ? Math.sin(player.run) * 1.5 : 0;
      ctx.save();
      ctx.translate(x + player.w / 2, y + bob);
      ctx.scale(player.facing, 1);
      if (player.dash > 0.85) {
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = "#ff7a22";
        ctx.fillRect(-player.facing * 45, 8, 35, 18);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = "#1b1118";
      ctx.fillRect(-11, 11, 22, 24);
      ctx.fillStyle = "#d94a2b";
      ctx.fillRect(-9, 13, 18, 14);
      ctx.fillStyle = "#f0b17e";
      ctx.fillRect(-8, 0, 16, 13);
      ctx.fillStyle = "#24151a";
      ctx.fillRect(-10, -3, 20, 6);
      ctx.fillStyle = "#ffdd73";
      ctx.fillRect(3, 4, 3, 3);
      ctx.fillStyle = "#0b090b";
      ctx.fillRect(-10, 34, 8, 5);
      ctx.fillRect(4, 34, 8, 5);
      ctx.restore();
    };

    const drawLava = (t: number) => {
      const top = sy(lava);
      const glow = ctx.createLinearGradient(0, top - 45, 0, top + 80);
      glow.addColorStop(0, "rgba(255,72,0,0)");
      glow.addColorStop(0.45, "rgba(255,66,0,.38)");
      glow.addColorStop(1, "#a51605");
      ctx.fillStyle = glow;
      ctx.fillRect(0, top - 45, W, H - top + 45);
      ctx.beginPath();
      ctx.moveTo(0, top);
      for (let x = 0; x <= W; x += 12) ctx.lineTo(x, top + Math.sin(x * 0.025 + t * 5) * 8 + Math.sin(x * 0.071 - t * 3) * 4);
      ctx.lineTo(W, H);
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.fillStyle = "#ff4b08";
      ctx.shadowBlur = 24;
      ctx.shadowColor = "#ff3b00";
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "#ffd34d";
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = "#a71608";
      for (let x = 20; x < W; x += 72) {
        const yy = top + 28 + Math.sin(x + t * 3) * 13;
        ctx.fillRect(x, yy, 38, 5);
      }
    };

    const render = (t: number) => {
      ctx.save();
      if (shake > 0) {
        ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
        shake *= 0.9;
      }
      drawCave(t);
      if (screenRef.current === "menu") {
        const menuTop = H - 95 - Math.sin(t * 1.8) * 6;
        ctx.fillStyle = "#ff4a08";
        ctx.fillRect(0, menuTop, W, H - menuTop);
        ctx.strokeStyle = "#ffcf45";
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(0, menuTop);
        for (let x = 0; x <= W; x += 18) ctx.lineTo(x, menuTop + Math.sin(x * 0.035 + t * 4) * 7);
        ctx.stroke();
        ctx.globalAlpha = 0.3;
        for (let i = 0; i < 8; i++) {
          ctx.fillStyle = "#ff8a27";
          ctx.fillRect((i * 139 + t * 22) % W, H - 130 - (i % 3) * 35, 4, 4);
        }
        ctx.globalAlpha = 1;
      } else {
        levelData.platforms.forEach(drawPlatform);
        levelData.jets.forEach((jet) => {
          const x = jet.x;
          const y = sy(jet.y);
          const active = Math.sin(elapsed * 2.1 + jet.phase) > 0.25;
          ctx.fillStyle = "#4a3030";
          ctx.fillRect(x - 16, y - 7, 32, 12);
          if (active) {
            const flame = ctx.createLinearGradient(0, y, 0, y - 115);
            flame.addColorStop(0, "#fff06a");
            flame.addColorStop(0.35, "#ff6b0a");
            flame.addColorStop(1, "rgba(255,35,0,0)");
            ctx.fillStyle = flame;
            ctx.beginPath();
            ctx.moveTo(x - 13, y);
            ctx.lineTo(x - 8, y - 75);
            ctx.lineTo(x, y - 112 - Math.sin(t * 16) * 10);
            ctx.lineTo(x + 10, y - 67);
            ctx.lineTo(x + 13, y);
            ctx.fill();
          }
        });
        rocks.forEach((rock) => {
          ctx.save();
          ctx.translate(rock.x, sy(rock.y));
          ctx.rotate(rock.spin);
          ctx.fillStyle = "#221c20";
          ctx.beginPath();
          ctx.moveTo(-rock.r, -rock.r * 0.4);
          ctx.lineTo(-rock.r * 0.35, -rock.r);
          ctx.lineTo(rock.r * 0.7, -rock.r * 0.7);
          ctx.lineTo(rock.r, rock.r * 0.35);
          ctx.lineTo(0, rock.r);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = "#754234";
          ctx.fillRect(-rock.r * 0.35, -rock.r * 0.45, rock.r * 0.7, rock.r * 0.25);
          ctx.restore();
        });
        particles.forEach((p) => {
          ctx.globalAlpha = Math.max(0, p.life / p.max);
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x, sy(p.y), p.size, p.size);
        });
        ctx.globalAlpha = 1;
        if (sy(LEVEL_HEIGHT) > -120 && sy(LEVEL_HEIGHT) < H + 100) {
          const portalY = sy(LEVEL_HEIGHT);
          ctx.strokeStyle = "#ffd66b";
          ctx.lineWidth = 9;
          ctx.shadowColor = "#ff5d18";
          ctx.shadowBlur = 25;
          ctx.beginPath();
          ctx.ellipse(W / 2, portalY, 42, 62, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.fillStyle = "rgba(255,86,20,.25)";
          ctx.fill();
          pixelText("ESCAPE", W / 2, portalY - 82, 17, "#ffd77b", "center");
        }
        drawPlayer();
        drawLava(t);
        if (player.y - lava < 150 && screenRef.current === "playing") {
          ctx.fillStyle = `rgba(255,20,0,${0.05 + Math.sin(t * 9) * 0.04})`;
          ctx.fillRect(0, 0, W, H);
        }
        if (shiftFlash > 0) {
          const alpha = Math.min(1, shiftFlash * 1.4);
          ctx.fillStyle = `rgba(255,45,5,${alpha * 0.12})`;
          ctx.fillRect(0, 0, W, H);
          pixelText(`SECTOR ${String(mapSector + 1).padStart(2, "0")}`, W / 2, H / 2 - 8, 42, "#ffbd63", "center");
          pixelText("DUNGEON RECONFIGURED · TRAPS MUTATED", W / 2, H / 2 + 25, 13, "#f47a42", "center");
        }
      }
      ctx.restore();
    };

    const loop = (now: number) => {
      const dt = Math.min(0.025, (now - last) / 1000);
      last = now;
      update(dt);
      render(now / 1000);
      animation = requestAnimationFrame(loop);
    };
    animation = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(animation);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      audio.dispose();
    };
  }, [level, sound, volume]);

  useEffect(() => {
    localStorage.setItem("risingHellSound", String(sound));
    localStorage.setItem("risingHellVolume", String(volume));
  }, [sound, volume]);

  const play = () => commandRef.current("play");
  const restart = () => commandRef.current("restart");
  const menu = () => commandRef.current("menu");
  const pause = () => commandRef.current("pause");
  const nextLevel = () => {
    launchNextLevelRef.current = true;
    setLevel((value) => value + 1);
  };

  return (
    <main className="game-shell">
      <div className="ambient-glow" />
      <section className="game-frame" aria-label="Rising Hell game">
        <canvas ref={canvasRef} width={W} height={H} />

        {screen !== "menu" && (
          <header className="hud">
            <div className="brand-mini"><span>RISING</span> HELL</div>
            <div className="hud-stat"><small>TIME</small><strong>{stats.time.toFixed(1)}s</strong></div>
            <div className="hud-stat"><small>HEIGHT</small><strong>{stats.height}m</strong></div>
            <div className={`stage stage-${stats.stage.replace(" ", "-").toLowerCase()}`}>
              <small>THREAT</small><strong>{stats.stage}</strong>
            </div>
            <button className="icon-button" onClick={pause} aria-label={screen === "paused" ? "Resume" : "Pause"}>
              {screen === "paused" ? "▶" : "Ⅱ"}
            </button>
          </header>
        )}

        {screen === "playing" && (
          <div className="control-hint">
            <span><kbd>A</kbd><kbd>D</kbd> MOVE</span>
            <span><kbd>SPACE</kbd> DOUBLE JUMP</span>
            <span><kbd>SHIFT</kbd> DASH</span>
          </div>
        )}

        {screen === "menu" && (
          <div className="menu-screen">
            <div className="eyebrow">A ONE-LIFE ASCENT</div>
            <h1><span>RISING</span> HELL</h1>
            <p className="tagline">THE ONLY WAY OUT IS UP.</p>
            <div className="menu-actions">
              <button className="primary-button" onClick={play}><span>PLAY</span><i>BEGIN ASCENT</i></button>
              <button onClick={() => setShowHow(true)}>HOW TO PLAY</button>
              <button onClick={() => setShowSettings(true)}>SETTINGS</button>
            </div>
            <div className="high-score"><small>HIGH SCORE</small><strong>{highScore.toLocaleString()}</strong></div>
            <div className="version">LEVEL {level} · NO CHECKPOINTS · NO MERCY</div>
          </div>
        )}

        {screen === "paused" && (
          <div className="overlay">
            <div className="panel compact">
              <div className="eyebrow">THE INFERNO WAITS</div>
              <h2>PAUSED</h2>
              <button className="primary-button" onClick={pause}>RESUME</button>
              <button onClick={menu}>ABANDON RUN</button>
            </div>
          </div>
        )}

        {screen === "gameover" && (
          <div className="overlay death-overlay">
            <div className="panel result-panel">
              <div className="skull-mark">×</div>
              <div className="eyebrow">THE LAVA CLAIMED YOU</div>
              <h2>GAME OVER</h2>
              <div className="results">
                <div><small>SURVIVED</small><strong>{stats.time.toFixed(1)}s</strong></div>
                <div><small>HEIGHT</small><strong>{stats.height}m</strong></div>
                <div><small>SCORE</small><strong>{stats.score.toLocaleString()}</strong></div>
              </div>
              <button className="primary-button" onClick={restart}>RISE AGAIN</button>
              <button onClick={menu}>MAIN MENU</button>
            </div>
          </div>
        )}

        {screen === "victory" && (
          <div className="overlay victory-overlay">
            <div className="panel result-panel">
              <div className="portal-mark" />
              <div className="eyebrow">THE GATE HAS OPENED</div>
              <h2>LEVEL COMPLETED</h2>
              <div className="results">
                <div><small>TIME</small><strong>{stats.time.toFixed(1)}s</strong></div>
                <div><small>HEIGHT</small><strong>{stats.height}m</strong></div>
                <div><small>SCORE</small><strong>{stats.score.toLocaleString()}</strong></div>
              </div>
              <button className="primary-button" onClick={nextLevel}>NEXT LEVEL</button>
              <button onClick={menu}>MAIN MENU</button>
            </div>
          </div>
        )}

        {showHow && (
          <div className="overlay dialog-overlay">
            <div className="panel info-panel">
              <button className="close-button" onClick={() => setShowHow(false)} aria-label="Close">×</button>
              <div className="eyebrow">SURVIVAL MANUAL</div>
              <h2>CLIMB OR BURN</h2>
              <p>Reach the escape portal before the lava reaches you. There are no second chances.</p>
              <div className="instructions">
                <div><kbd>A</kbd><kbd>D</kbd><span><b>MOVE</b>Keep your momentum</span></div>
                <div><kbd>SPACE</kbd><span><b>DOUBLE JUMP</b>Jump again in mid-air</span></div>
                <div><kbd>SHIFT</kbd><span><b>DASH</b>Burst through long gaps</span></div>
                <div><kbd>ESC</kbd><span><b>PAUSE</b>Catch your breath</span></div>
              </div>
              <p className="warning-copy">Spikes, falling rocks, fire jets, and lava are instantly fatal.</p>
              <button className="primary-button" onClick={() => { setShowHow(false); play(); }}>I'M READY</button>
            </div>
          </div>
        )}

        {showSettings && (
          <div className="overlay dialog-overlay">
            <div className="panel info-panel settings-panel">
              <button className="close-button" onClick={() => setShowSettings(false)} aria-label="Close">×</button>
              <div className="eyebrow">SYSTEM</div>
              <h2>SETTINGS</h2>
              <label className="toggle-row">
                <span><b>SOUND & AMBIENCE</b><small>Music, hazards, and feedback</small></span>
                <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} />
                <i />
              </label>
              <label className="volume-row">
                <span><b>MASTER VOLUME</b><output>{volume}%</output></span>
                <input type="range" min="0" max="100" value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
              </label>
              <p className="saved-copy">Settings are saved automatically.</p>
            </div>
          </div>
        )}
      </section>
     {screen === "playing" && (navigator.maxTouchPoints > 0 || "ontouchstart" in window) && <TouchControls />}
      <footer>RISING HELL <span>·</span> SURVIVE THE ASCENT</footer>
      <footer>RISING HELL <span>·</span> SURVIVE THE ASCENT</footer>
    </main>
  );
}
