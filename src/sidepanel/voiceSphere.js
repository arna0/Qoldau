// Qolqanat 3D Voice-Reactive Jarvis Sphere (Canvas 2D — 100% local, 60fps, zero external libs)
// Renders a calm, luminous 3D Fibonacci particle sphere with orbital rings in the
// black-purple-magenta palette that visibly expands, ripples, and reacts to voice energy.

const STATE_PALETTES = {
  idle: { core: '#9B8CFF', accent: '#DF36B0', ring: 'rgba(217, 11, 126, 0.45)', glow: 'rgba(176, 11, 140, 0.32)' },
  standby: { core: '#C084FC', accent: '#D90B7E', ring: 'rgba(217, 48, 168, 0.55)', glow: 'rgba(176, 11, 140, 0.4)' },
  listening: { core: '#F472B6', accent: '#E879F9', ring: 'rgba(244, 114, 182, 0.85)', glow: 'rgba(217, 11, 126, 0.55)' },
  speaking: { core: '#C4B5FD', accent: '#A855F7', ring: 'rgba(168, 85, 247, 0.75)', glow: 'rgba(124, 11, 158, 0.5)' },
  pinging: { core: '#FCD34D', accent: '#F59E0B', ring: 'rgba(251, 191, 36, 0.7)', glow: 'rgba(245, 158, 11, 0.4)' },
  connected: { core: '#6EE7B7', accent: '#10B981', ring: 'rgba(52, 211, 153, 0.75)', glow: 'rgba(16, 185, 129, 0.42)' },
  error: { core: '#FDA4AF', accent: '#F43F5E', ring: 'rgba(251, 113, 133, 0.75)', glow: 'rgba(244, 63, 94, 0.42)' },
};

export class VoiceReactiveSphere {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.state = 'idle';
    this.hearing = false;

    this.energy = 0;         // Current smoothed acoustic energy (0..1)
    this.targetEnergy = 0;   // Target energy driven by speech/mic impulses
    this.rotationY = 0;
    this.rotationX = 0.28;
    this.ripples = [];
    this.rafId = null;

    // Precompute 160 points evenly distributed on a 3D Fibonacci sphere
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
      this.pulse(0.85);
    }
  }

  /**
   * Triggers a voice reactivity spike + outward acoustic ripple (called on sound/interim/final speech).
   */
  pulse(strength = 0.7) {
    const clamped = Math.max(0.15, Math.min(1, Number(strength) || 0.6));
    this.targetEnergy = Math.max(this.targetEnergy, clamped);
    if (this.ripples.length < 4) {
      this.ripples.push({ r: 0.68, alpha: 0.72 * clamped });
    }
  }

  start() {
    if (!this.ctx || this.rafId !== null) return;
    const render = (nowMs) => {
      this.draw(nowMs * 0.001);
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

  draw(t) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const baseR = Math.min(w, h) * 0.31;
    const palette = STATE_PALETTES[this.state] || STATE_PALETTES.idle;

    // Sustained lively motion while actively hearing speech or speaking
    if (this.hearing) {
      this.targetEnergy = Math.max(this.targetEnergy, 0.55 + Math.abs(Math.sin(t * 9)) * 0.4);
    } else if (this.state === 'listening') {
      this.targetEnergy = Math.max(this.targetEnergy, 0.26 + Math.abs(Math.sin(t * 4.2)) * 0.14);
    } else if (this.state === 'speaking') {
      this.targetEnergy = Math.max(this.targetEnergy, 0.4 + Math.abs(Math.sin(t * 7.5)) * 0.3);
    }

    // Smooth energy rise & natural decay
    this.energy += (this.targetEnergy - this.energy) * 0.16;
    this.targetEnergy *= 0.91;

    this.rotationY += 0.008 + this.energy * 0.032;
    this.rotationX = 0.25 + Math.sin(t * 0.7) * 0.12;

    ctx.clearRect(0, 0, w, h);

    // 1. Soft central aura
    const auraR = baseR * (1.42 + this.energy * 0.28);
    const aura = ctx.createRadialGradient(cx, cy, baseR * 0.15, cx, cy, auraR);
    aura.addColorStop(0, palette.glow);
    aura.addColorStop(0.65, 'rgba(124, 11, 158, 0.12)');
    aura.addColorStop(1, 'rgba(10, 2, 22, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, auraR, 0, Math.PI * 2);
    ctx.fill();

    // 2. Outward acoustic voice ripples
    for (let i = this.ripples.length - 1; i >= 0; i -= 1) {
      const rip = this.ripples[i];
      rip.r += 0.016 + this.energy * 0.012;
      rip.alpha *= 0.94;
      if (rip.alpha < 0.03 || rip.r > 1.55) {
        this.ripples.splice(i, 1);
        continue;
      }
      ctx.strokeStyle = palette.accent;
      ctx.globalAlpha = rip.alpha;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, baseR * rip.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // 3. Concentric tilted Jarvis orbital rings
    ctx.save();
    ctx.translate(cx, cy);
    for (let ringIdx = 0; ringIdx < 2; ringIdx += 1) {
      ctx.save();
      ctx.rotate(ringIdx === 0 ? t * 0.45 : -t * 0.35 + 1.1);
      ctx.scale(1, ringIdx === 0 ? 0.42 : 0.62);
      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1.4;
      ctx.setLineDash(ringIdx === 0 ? [18, 8] : [6, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, baseR * (1.2 + ringIdx * 0.12 + this.energy * 0.12), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.setLineDash([]);
    ctx.restore();

    // 4. 3D Fibonacci Particle Sphere (expands & waves dynamically with voice energy)
    const cosY = Math.cos(this.rotationY);
    const sinY = Math.sin(this.rotationY);
    const cosX = Math.cos(this.rotationX);
    const sinX = Math.sin(this.rotationX);

    const projected = [];
    for (let i = 0; i < this.points.length; i += 1) {
      const p = this.points[i];
      // Voice wave displacement across sphere surface
      const wave = 1 + this.energy * 0.24 * Math.sin(p.phase + t * 9.5);
      const x0 = p.x * wave;
      const y0 = p.y * wave;
      const z0 = p.z * wave;

      // Rotate Y then X
      const x1 = x0 * cosY - z0 * sinY;
      const z1 = x0 * sinY + z0 * cosY;
      const y2 = y0 * cosX - z1 * sinX;
      const z2 = y0 * sinX + z1 * cosX;

      const depth = (z2 + 1.6) / 2.6; // ~0.23..1.0
      projected.push({
        sx: cx + x1 * baseR,
        sy: cy + y2 * baseR,
        z: z2,
        depth,
      });
    }

    projected.sort((a, b) => a.z - b.z);

    // Draw subtle core inner sphere tint
    const coreGrad = ctx.createRadialGradient(
      cx - baseR * 0.22,
      cy - baseR * 0.22,
      baseR * 0.08,
      cx,
      cy,
      baseR * (0.95 + this.energy * 0.14)
    );
    coreGrad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    coreGrad.addColorStop(0.55, palette.glow);
    coreGrad.addColorStop(1, 'rgba(18, 3, 38, 0.18)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * (0.94 + this.energy * 0.12), 0, Math.PI * 2);
    ctx.fill();

    // Draw 3D particles front-to-back
    for (let i = 0; i < projected.length; i += 1) {
      const pt = projected[i];
      const dotR = (1.1 + pt.depth * 1.9) * (1 + this.energy * 0.22);
      ctx.globalAlpha = Math.max(0.18, Math.min(1, pt.depth * 0.95));
      ctx.fillStyle = pt.z > 0.35 ? '#FFFFFF' : pt.z > 0 ? palette.core : palette.accent;
      ctx.beginPath();
      ctx.arc(pt.sx, pt.sy, dotR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
