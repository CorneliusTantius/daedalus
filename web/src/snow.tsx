import { useEffect, useRef } from 'preact/hooks';
import { signal } from '@preact/signals';

// The December surprise. A cosmetic choice, so it stays in this browser.
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const saved = localStorage.getItem('snow');
export const snow = signal(!still && (saved ? saved === '1' : new Date().getMonth() === 11));
export const toggleSnow = () => { snow.value = !snow.value; localStorage.setItem('snow', snow.value ? '1' : '0'); };

export function Snow() {
  const ref = useRef<HTMLCanvasElement>(null);
  const on = snow.value;
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const g = c.getContext('2d')!;
    const flakes = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() * 1.6 + .4, v: Math.random() * .5 + .2, p: Math.random() * 6 }));
    let frame = 0;
    const draw = (t: number) => {
      if (c.width !== innerWidth || c.height !== innerHeight) { c.width = innerWidth; c.height = innerHeight; }
      g.clearRect(0, 0, c.width, c.height);
      g.fillStyle = '#dff8ff';
      for (const f of flakes) {
        f.y = (f.y + f.v / c.height) % 1;
        g.globalAlpha = .12 + f.r * .14;
        g.beginPath();
        g.arc(f.x * c.width + Math.sin(t / 2000 + f.p) * 14, f.y * c.height, f.r, 0, 7);
        g.fill();
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [on]);
  return on ? <canvas ref={ref} class="snow" aria-hidden="true" /> : null;
}
