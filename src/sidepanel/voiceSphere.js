// Qolqanat 3D Voice-Reactive Jarvis Sphere + Daccord Neon Cyan->Magenta Live Waveform
// Runs 100% locally on Canvas 2D at 60fps. Styled after the Daccord Figma palette:
// electric blue-violet (#4B4AEF), pastel orchid-magenta (#E676D7), and cyan (#2CE6F5).

const STATE_PALETTES = {
  idle: {
    core: '#E676D7',
    accent: '#2CE6F5',
    mid: '#7B5CE6',
    ring: 'rgba(255, 255, 255, 0.42)',
    glow: 'rgba(230, 118, 215, 0.38)',
  },
  standby: {
    core: '#F093FB',
    accent: '#29E0FF',
    mid: '#6E6BFF',
    ring: 'rgba(41, 224, 255, 0.6)',
    glow: 'rgba(123, 92, 230, 0.46)',
  },
  listening: {
    core: '#FFFFFF',
    accent: '#2CE6F5',
    mid: '#E83DFF',
    ring: 'rgba(44, 230, 245, 0.9)',
    glow: 'rgba(232, 61, 255, 0.52)',
  },
  speaking: {
    core: '#DDD6FE',
    accent: '#B56CF5',
    mid: '#5E6BFF',
    ring: 'rgba(181, 108, 245, 0.8)',
    glow: 'rgba(94, 107, 255, 0.48)',
  },
  thinking: {
    core: '#E0F7FF',
    accent: '#2CE6F5',
    mid: '#4B4AEF',
    ring: 'rgba(44, 230, 245, 0.88)',
    glow: 'rgba(75, 74, 239, 0.56)',
  },
  pinging: {
    core: '#FDE68A',
    accent: '#FFBD2E',
    mid: '#F59E0B',
    ring: 'rgba(255, 189, 46, 0.8)',
    glow: 'rgba(255, 189, 46, 0.4)',
  },
  connected: {
    core: '#A7F3D0',
    accent: '#27C93F',
    mid: '#2CE6F5',
    ring: 'rgba(39, 201, 63, 0.85)',
    glow: 'rgba(44, 230, 245, 0.45)',
  },
  error: {
    core: '#FECDD3',
    accent: '#FF5F56',
    mid: '#E11D48',
    ring: 'rgba(255, 95, 86, 0.82)',
    glow: 'rgba(255, 95, 86, 0.45)',
  },
};

export class VoiceReactiveSphere {
  constructor(sphereCanvas, waveCanvas = null) {
    this.canvas = sphereCanvas;
    this.ctx = sphereCanvas ? sphereCanvas.getContext('2d') : null;
    this.waveCanvas = waveCanvas;
    this.waveCtx = waveCanvas ? waveCanvas.getContext('2d') : null;

    this.state = 'idle';
    this.hearing = false;

    this.energy = 0;
    this.targetEnergy = 0;
    this.rotationY = 0;
    this.rotationX = 0.25;
    this.ripples = [];
    this.rafId = null;

    // 160 points evenly distributed on a 3D Fibonacci sphere
    this.points = [];
    const count = 160;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i += 1) {
      const y = 1 - (i / (count - 1)) * 2;
      const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      this.points.push({
        x: Math.cos(theta) * radiusAtY,
        y,
        z: Math.sin(theta) * radiusAtY,
        phase: (i * 0.37) % (Math.PI * 2),
      });
    }
  }

  setState(nextState) {
    this.state = STATE_PALETTES[nextState] ? nextState : 'idle';
    if (nextState === 'listening' || nextState === 'connected') {
      this.pulse(0.75);
    }
  }

  setHearing(active) {
    this.hearing = Boolean(active);
    if (this.hearing) {
      this.pulse(0.88);
    }
  }

  pulse(strength = 0.72) {
    const clamped = Math.max(0.18, Math.min(1, Number(strength) || 0.65));
    this.targetEnergy = Math.max(this.targetEnergy, clamped);
    if (this.ripples.length < 4) {
      this.ripples.push({ r: 0.72, alpha: 0.75 * clamped });
    }
  }

  start() {
    if (!this.ctx || this.rafId !== null) return;
    const render = (nowMs) => {
      // Skip 2D canvas redraws while Voice tab is hidden so Head Mouse MediaPipe gets full GPU bandwidth
      if (!document.hidden && this.canvas.offsetParent !== null) {
        const t = nowMs * 0.001;
        this.stepEnergy(t);
        this.drawSphere(t);
        this.drawWaveform(t);
      }
      this.rafId = window.requestAnimationFrame(render);
    };
    this.rafId = window.requestAnimationFrame(render);
  }

  stop() {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  stepEnergy(t) {
    if (this.hearing) {
      this.targetEnergy = Math.max(this.targetEnergy, 0.58 + Math.abs(Math.sin(t * 9.5)) * 0.4);
    } else if (this.state === 'listening') {
      this.targetEnergy = Math.max(this.targetEnergy, 0.28 + Math.abs(Math.sin(t * 4.5)) * 0.16);
    } else if (this.state === 'speaking') {
      this.targetEnergy = Math.max(this.targetEnergy, 0.42 + Math.abs(Math.sin(t * 7.2)) * 0.28);
    } else if (this.state === 'thinking') {
      this.targetEnergy = Math.max(this.targetEnergy, 0.36 + Math.abs(Math.sin(t * 5.6)) * 0.22);
    }

    this.energy += (this.targetEnergy - this.energy) * 0.16;
    this.targetEnergy *= 0.91;

    this.rotationY += 0.007 + this.energy * 0.032;
    this.rotationX = 0.24 + Math.sin(t * 0.65) * 0.12;
  }

  drawSphere(t) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const baseR = Math.min(w, h) * 0.34;
    const palette = STATE_PALETTES[this.state] || STATE_PALETTES.idle;

    ctx.clearRect(0, 0, w, h);

    // 1. Soft dark-indigo depth halo + 3D luminous orb so particles pop crisply on the bright banner
    const backdropGrad = ctx.createRadialGradient(cx, cy, baseR * 0.15, cx, cy, baseR * 1.18);
    backdropGrad.addColorStop(0, 'rgba(26, 24, 62, 0.62)');
    backdropGrad.addColorStop(0.68, 'rgba(32, 28, 72, 0.36)');
    backdropGrad.addColorStop(1, 'rgba(28, 30, 51, 0)');
    ctx.fillStyle = backdropGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 1.18, 0, Math.PI * 2);
    ctx.fill();

    const bodyGrad = ctx.createRadialGradient(
      cx - baseR * 0.28,
      cy - baseR * 0.28,
      baseR * 0.08,
      cx,
      cy,
      baseR * (1.06 + this.energy * 0.14)
    );
    bodyGrad.addColorStop(0, 'rgba(255, 255, 255, 0.56)');
    bodyGrad.addColorStop(0.4, palette.glow);
    bodyGrad.addColorStop(0.82, 'rgba(75, 74, 239, 0.36)');
    bodyGrad.addColorStop(1, 'rgba(28, 30, 51, 0)');
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * (1.1 + this.energy * 0.18), 0, Math.PI * 2);
    ctx.fill();

    // 2. Outward voice-reactive ripples
    for (let i = this.ripples.length - 1; i >= 0; i -= 1) {
      const rip = this.ripples[i];
      rip.r += 0.017 + this.energy * 0.012;
      rip.alpha *= 0.94;
      if (rip.alpha < 0.03 || rip.r > 1.55) {
        this.ripples.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = rip.alpha;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * rip.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 3. Tilted orbital Jarvis rings
    ctx.save();
    ctx.translate(cx, cy);
    for (let ringIdx = 0; ringIdx < 2; ringIdx += 1) {
      ctx.save();
      ctx.rotate(ringIdx === 0 ? t * 0.42 : -t * 0.34 + 1.05);
      ctx.scale(1, ringIdx === 0 ? 0.4 : 0.62);
      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1.6;
      ctx.setLineDash(ringIdx === 0 ? [20, 8] : [6, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, baseR * (1.18 + ringIdx * 0.12 + this.energy * 0.12), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // 4. 3D Fibonacci Particle Lattice
    const cosY = Math.cos(this.rotationY);
    const sinY = Math.sin(this.rotationY);
    const cosX = Math.cos(this.rotationX);
    const sinX = Math.sin(this.rotationX);

    const projected = [];
    for (let i = 0; i < this.points.length; i += 1) {
      const p = this.points[i];
      const wave = 1 + this.energy * 0.24 * Math.sin(p.phase + t * 9.5);
      const x0 = p.x * wave;
      const y0 = p.y * wave;
      const z0 = p.z * wave;

      const x1 = x0 * cosY - z0 * sinY;
      const z1 = x0 * sinY + z0 * cosY;
      const y2 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;

      const depth = (z2 + 1.6) / 2.6;
      projected.push({
        sx: cx + x1 * baseR,
        sy: cy + y2 * baseR,
        z: z2,
        depth,
      });
    }

    projected.sort((a, b) => a.z - b.z);

    for (let i = 0; i < projected.length; i += 1) {
      const pt = projected[i];
      const dotR = (1.2 + pt.depth * 2.1) * (1 + this.energy * 0.2);
      ctx.globalAlpha = Math.max(0.24, Math.min(1, pt.depth * 0.98));
      ctx.fillStyle = pt.z > 0.35 ? '#FFFFFF' : pt.z > 0 ? palette.accent : palette.core;
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Draws Daccord's signature neon cyan -> electric indigo -> vivid magenta
   * horizontal voice audio waveform bar.
   */
  drawWaveform(t) {
    if (!this.waveCtx || !this.waveCanvas) return;
    const ctx = this.waveCtx;
    const w = this.waveCanvas.width;
    const h = this.waveCanvas.height;
    const midY = h / 2;

    ctx.clearRect(0, 0, w, h);

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#29E0FF');
    grad.addColorStop(0.5, '#5E6BFF');
    grad.addColorStop(1, '#E83DFF');

    const barCount = 34;
    const gap = w / barCount;
    const barW = Math.max(3, gap * 0.48);
    // Gentle organic Daccord waveform silhouette at rest, surging vibrantly when voice is active
    const activeBoost = 0.46 + this.energy * 0.54;

    ctx.fillStyle = grad;
    for (let i = 0; i < barCount; i += 1) {
      const norm = i / (barCount - 1);
      // Multi-lobe bell envelope inspired by Daccord's glowing voice dock
      const bell = Math.pow(Math.sin(norm * Math.PI), 0.78);
      const lobe = 0.65 + 0.35 * Math.abs(Math.sin(norm * Math.PI * 3 + t * 1.4));
      const osc =
        0.55 +
        0.27 * Math.sin(t * (3.2 + this.energy * 6.5) + i * 0.68) +
        0.18 * Math.cos(t * (4.6 + this.energy * 7.5) - i * 0.45);
      const barH = Math.max(4, bell * lobe * osc * (h - 6) * activeBoost);
      const x = i * gap + (gap - barW) / 2;
      const y = midY - barH / 2;

      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, barW / 2);
      ctx.fill();
    }
  }
}
