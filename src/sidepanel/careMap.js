// Qoldau Interactive Care Map (100% MV3 CSP-Safe Canvas 2D — Zero External Iframe Blocks)
// Renders your live GPS location + ranked care centers with distance rings, clickable pins,
// and full Dark Moss / Classroom Daylight Oat theme adaptation.

export class CareMapCanvas {
  constructor(canvas, { onSelectCenter = () => {} } = {}) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.onSelectCenter = onSelectCenter;
    this.userLoc = { lat: 42.3417, lng: 69.5901, label: 'Shymkent' };
    this.centers = [];
    this.selectedId = null;
    this.lightMode = false;
    this.pinHits = [];

    if (this.canvas) {
      this.canvas.addEventListener('click', (e) => this.handleClick(e));
    }
  }

  setLightMode(isLight) {
    this.lightMode = Boolean(isLight);
    this.render();
  }

  setData({ userLoc, centers = [], selectedId = null }) {
    if (userLoc) this.userLoc = userLoc;
    this.centers = Array.isArray(centers) ? centers : [];
    this.selectedId = selectedId || this.centers[0]?.id || null;
    this.render();
  }

  selectCenter(id) {
    this.selectedId = id;
    this.render();
  }

  handleClick(e) {
    if (!this.canvas || !this.pinHits.length) return;
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = this.canvas.width / Math.max(1, rect.width);
    const scaleY = this.canvas.height / Math.max(1, rect.height);
    const mx = (e.clientX - rect.left) * scaleX;
    const my = (e.clientY - rect.top) * scaleY;

    let best = null;
    let bestD = 26;
    for (const hit of this.pinHits) {
      const d = Math.hypot(mx - hit.x, my - hit.y);
      if (d < bestD) {
        bestD = d;
        best = hit;
      }
    }
    if (best) {
      this.selectedId = best.center.id;
      this.render();
      this.onSelectCenter(best.center);
    }
  }

  render() {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w / 2;
    const cy = h / 2;

    const palette = this.lightMode
      ? {
          bgTop: '#edf2e6',
          bgBot: '#e2ead7',
          grid: 'rgba(20, 42, 27, 0.08)',
          ring: 'rgba(27, 61, 38, 0.16)',
          ringText: '#496351',
          route: 'rgba(46, 102, 37, 0.5)',
          youFill: '#0369a1',
          youHalo: 'rgba(3, 105, 161, 0.18)',
          pinFill: '#1b3d26',
          pinActive: '#2e6625',
          pinText: '#f4f8ec',
          labelBg: 'rgba(20, 42, 27, 0.88)',
          labelText: '#f6f5ee',
        }
      : {
          bgTop: '#132219',
          bgBot: '#0c1710',
          grid: 'rgba(244, 243, 236, 0.05)',
          ring: 'rgba(199, 240, 61, 0.16)',
          ringText: '#8ea493',
          route: 'rgba(199, 240, 61, 0.45)',
          youFill: '#7dd3fc',
          youHalo: 'rgba(125, 211, 252, 0.2)',
          pinFill: '#2b4735',
          pinActive: '#c7f03d',
          pinText: '#f4f3ec',
          pinActiveText: '#0c1810',
          labelBg: 'rgba(11, 21, 14, 0.9)',
          labelText: '#f4f3ec',
        };

    // 1. Topographic Moss Background
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, palette.bgTop);
    bg.addColorStop(1, palette.bgBot);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 2. Subtle Street-Grid Lines
    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 1;
    for (let x = 28; x < w; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 24; y < h; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // 3. Determine geographic scale so all top centers fit comfortably around the user
    const cosLat = Math.cos((this.userLoc.lat * Math.PI) / 180);
    let maxKm = 2.5;
    for (const c of this.centers) {
      const dxKm = (c.lng - this.userLoc.lng) * 111.32 * cosLat;
      const dyKm = (c.lat - this.userLoc.lat) * 110.57;
      maxKm = Math.max(maxKm, Math.hypot(dxKm, dyKm) * 1.28);
    }
    maxKm = Math.min(25, Math.max(1.5, maxKm));
    const pxPerKm = (Math.min(w, h) * 0.43) / maxKm;

    // 4. Concentric Distance Rings
    const ringSteps = maxKm > 8 ? [2, 5, 10] : maxKm > 4 ? [1, 3, 5] : [0.5, 1.5, 2.5];
    ctx.strokeStyle = palette.ring;
    ctx.setLineDash([4, 4]);
    ctx.font = '600 10px Onest, sans-serif';
    ctx.fillStyle = palette.ringText;
    for (const km of ringSteps) {
      const r = km * pxPerKm;
      if (r < 14 || r > Math.min(w, h) * 0.48) continue;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillText(`${km} km`, cx + 4, cy - r + 11);
    }
    ctx.setLineDash([]);

    // 5. Project Care Center Pins
    this.pinHits = [];
    const projected = this.centers.map((c, idx) => {
      const dxKm = (c.lng - this.userLoc.lng) * 111.32 * cosLat;
      const dyKm = (c.lat - this.userLoc.lat) * 110.57;
      const x = Math.max(24, Math.min(w - 24, cx + dxKm * pxPerKm));
      const y = Math.max(24, Math.min(h - 24, cy - dyKm * pxPerKm));
      return { center: c, idx, x, y, active: c.id === this.selectedId };
    });

    // Draw dashed route line to selected care center
    const activePin = projected.find((p) => p.active);
    if (activePin) {
      ctx.strokeStyle = palette.route;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(activePin.x, activePin.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 6. Draw User Location Pin (Center)
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.fillStyle = palette.youHalo;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.youFill;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // 7. Draw Numbered Care Center Pins (draw active last so it sits on top)
    const ordered = [...projected].sort((a, b) => Number(a.active) - Number(b.active));
    for (const p of ordered) {
      this.pinHits.push(p);
      const r = p.active ? 12 : 9.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = p.active ? palette.pinActive : palette.pinFill;
      ctx.fill();

      ctx.font = p.active ? '800 11px Onest, sans-serif' : '700 10px Onest, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = p.active ? (palette.pinActiveText || palette.pinText) : palette.pinText;
      ctx.fillText(String(p.idx + 1), p.x, p.y + 0.5);
    }

    // 8. Floating Label for Selected Pin
    if (activePin) {
      const label = `#${activePin.idx + 1} ${activePin.center.shortName} · ${activePin.center.distanceKm.toFixed(1)} km`;
      ctx.font = '700 11px Onest, sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = Math.min(w - 16, tw + 16);
      const bx = Math.max(8, Math.min(w - bw - 8, activePin.x - bw / 2));
      const by = activePin.y > 46 ? activePin.y - 34 : activePin.y + 18;
      ctx.fillStyle = palette.labelBg;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, 22, 999);
      ctx.fill();
      ctx.fillStyle = palette.labelText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + bw / 2, by + 11.5, bw - 10);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }
}
