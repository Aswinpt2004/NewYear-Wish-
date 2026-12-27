import { memo, useEffect, useRef } from 'react';

interface Spark { x: number; y: number; vx: number; vy: number; age: number; life: number; color: string }
const colors = ['#ffd36b', '#fff3cf', '#9dbcff', '#ff9f7a', '#c9b3ff'];

/** Fireworks behind the greeting. With gentler motion it draws one still sky. */
export const CoverSky = memo(function CoverSky({ still }: { still: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d');
    if (!el || !ctx) return;
    let width = 0, height = 0, frame = 0, last = performance.now(), wait = .2;
    let sparks: Spark[] = [];
    const burst = (x: number, y: number, power: number) => {
      const color = colors[Math.floor(Math.random() * colors.length)];
      for (let i = 0; i < 80; i++) {
        const angle = i * 2.4, speed = power * (.35 + .65 * Math.sqrt(Math.random()));
        sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, age: 0, life: 1.5 + Math.random(), color: i % 5 ? color : '#fffbe8' });
      }
    };
    const advance = (dt: number) => {
      for (const s of sparks) {
        s.age += dt; s.x += s.vx * dt; s.y += s.vy * dt;
        s.vx *= Math.exp(-1.7 * dt); s.vy = s.vy * Math.exp(-1.7 * dt) + 34 * dt;
      }
      sparks = sparks.filter(s => s.age < s.life);
    };
    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
      for (const s of sparks) {
        ctx.globalAlpha = (1 - s.age / s.life) ** 1.4; ctx.strokeStyle = s.color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x - s.vx * .09, s.y - s.vy * .09); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    };
    const power = () => Math.min(width, height) * .42;
    const resize = () => {
      const ratio = Math.min(2, devicePixelRatio);
      width = el.clientWidth; height = el.clientHeight;
      el.width = width * ratio; el.height = height * ratio; ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (!still) return;
      sparks = [];
      for (const [x, y] of [[.14, .3], [.84, .24], [.7, .62]]) burst(width * x, height * y, power());
      for (let i = 0; i < 24; i++) advance(.025);
      draw();
    };
    const tick = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000); last = now; wait -= dt;
      if (wait <= 0) {
        // Keep the brightest bursts to the sides, clear of the words.
        const side = Math.random() < .5 ? Math.random() * .3 : .7 + Math.random() * .3;
        burst(width * side, height * (.12 + Math.random() * .42), power() * (.7 + Math.random() * .5));
        wait = .55 + Math.random() * .8;
      }
      advance(dt); draw(); frame = requestAnimationFrame(tick);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el); resize();
    if (!still) frame = requestAnimationFrame(tick);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [still]);
  return <canvas ref={canvas} className="cover-sky" aria-hidden="true"/>;
});
