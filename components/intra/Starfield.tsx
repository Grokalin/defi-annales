'use client';
import { useEffect, useRef } from 'react';

type Props = {
  /** Constellations dessinées dans l'espace 3D */
  constellations?: boolean;
  /** Vitesse d'avancée (1 = connexion) */
  speed?: number;
  count?: number;
  /** Change de valeur pour déclencher une brève accélération */
  boost?: number;
  className?: string;
};

const CONS = [
  [[-560, -280], [-460, -330], [-350, -265], [-372, -160], [-480, -130]],
  [[400, -320], [495, -255], [590, -305], [630, -190]],
  [[440, 190], [535, 255], [630, 232], [588, 335], [485, 325]],
  [[-590, 180], [-505, 232], [-536, 328]],
  [[-90, 360], [0, 402], [118, 386]],
];

/** Galaxie en perspective : les étoiles avancent vers l'écran, la caméra suit la souris. */
export default function Starfield({ constellations = false, speed = 1, count = 1100, boost = 0, className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const boostRef = useRef(0);

  useEffect(() => { if (boost) boostRef.current = 1; }, [boost]);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const DEPTH = 1700, SX = 1500, SY = 1000;
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const stars = Array.from({ length: count }, () => ({ x: rnd(-SX, SX), y: rnd(-SY, SY), z: rnd(30, DEPTH), ph: Math.random() * 6.28, b: rnd(0.45, 1) }));
    const cons = CONS.map((pts, i) => ({ pts, z: 720 + i * 80, ph: i * 1.7 }));
    let yaw = 0, pitch = 0, w = 0, h = 0, last = performance.now(), t = 0, raf = 0, stop = false;
    const mouse = { x: 0, y: 0 };

    const resize = () => {
      w = cv.clientWidth; h = cv.clientHeight;
      // tient compte du zoom de l'interface pour garder des étoiles nettes
      const z = w ? cv.getBoundingClientRect().width / w : 1;
      const dpr = Math.min((window.devicePixelRatio || 1) * (z || 1), 2.5);
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const onMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      if (!r.width || !r.height) return;
      mouse.x = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / r.width - 0.5));
      mouse.y = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / r.height - 0.5));
    };
    const onLeave = () => { mouse.x = 0; mouse.y = 0; };
    window.addEventListener('pointermove', onMove);
    document.addEventListener('pointerleave', onLeave);
    resize();

    const proj = (x: number, y: number, z: number) => {
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
      const X = x * cy - z * sy; let Z = x * sy + z * cy;
      const Y = y * cp - Z * sp; Z = y * sp + Z * cp;
      if (Z < 12) return null;
      const f = Math.min(w, h) * 0.9;
      return [w / 2 + (X / Z) * f, h / 2 + (Y / Z) * f, Z] as const;
    };
    const dot = (x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); };

    const frame = (now: number) => {
      if (stop) return;
      const dt = Math.max(0, Math.min(50, now - last)); last = now; t += dt / 1000;
      if (cv.clientWidth !== w || cv.clientHeight !== h) resize();
      yaw += (mouse.x * 0.24 - yaw) * 0.035;
      pitch += (mouse.y * 0.16 - pitch) * 0.035;
      boostRef.current *= 0.965;
      const v = reduce ? 0 : (0.045 + Math.hypot(mouse.x, mouse.y) * 0.09) * speed * (1 + boostRef.current * 14) * dt;
      ctx.clearRect(0, 0, w, h);
      for (const s of stars) {
        s.z -= v;
        if (s.z < 30) { s.z = DEPTH; s.x = rnd(-SX, SX); s.y = rnd(-SY, SY); }
        const p = proj(s.x, s.y, s.z);
        if (!p) continue;
        const k = 1 - p[2] / DEPTH;
        ctx.globalAlpha = Math.max(0, k) * s.b * (0.7 + 0.3 * Math.sin(t * 1.7 + s.ph));
        ctx.fillStyle = k > 0.78 ? '#FFFFFF' : '#CFE3F7';
        dot(p[0], p[1], 0.35 + k * k * 2.2);
      }
      if (constellations) {
        for (const c of cons) {
          const P = c.pts.map(([x, y]) => proj(x, y, c.z));
          if (P.some((q) => !q)) continue;
          const Q = P as (readonly [number, number, number])[];
          ctx.globalAlpha = 0.26 + 0.18 * Math.sin(t * 0.7 + c.ph);
          ctx.strokeStyle = '#378ADD'; ctx.lineWidth = 1;
          ctx.beginPath(); Q.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke();
          ctx.shadowColor = '#85B7EB'; ctx.shadowBlur = 8;
          Q.forEach((q, j) => { ctx.globalAlpha = 0.45 + 0.45 * Math.sin(t * 1.2 + j * 1.3 + c.ph); ctx.fillStyle = '#85B7EB'; dot(q[0], q[1], j % 2 ? 2.6 : 2.1); });
          const segs = Q.length - 1, u = ((((t * 0.07 + c.ph * 0.13) % 1) + 1) % 1) * segs, i = Math.floor(u), f = u - i;
          const a = Q[i], b = Q[i + 1];
          ctx.globalAlpha = 0.95; ctx.fillStyle = '#FFFFFF';
          dot(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, 1.7);
          ctx.shadowBlur = 0;
        }
      }
      ctx.globalAlpha = 1;
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      stop = true; cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', onLeave);
    };
  }, [constellations, speed, count]);

  return <canvas ref={ref} className={className} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', pointerEvents: 'none' }} />;
}
