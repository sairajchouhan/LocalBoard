/**
 * A spring (framer-motion / react-spring semantics: stiffness, damping, mass) as a CSS `linear()` easing and the time it
 * takes to settle, so CSS transitions and the Web Animations API move like Linear's springs without a frame loop.
 */
export function springEasing(stiffness: number, damping: number, mass = 1) {
  const dt = 1 / 240;
  let x = 0,
    v = 0,
    t = 0;
  const samples: number[] = [0];
  while (t < 2) {
    for (let i = 0; i < 4; i++) {
      const a = (-stiffness * (x - 1) - damping * v) / mass;
      v += a * dt;
      x += v * dt;
      t += dt;
    }
    samples.push(x);
    if (Math.abs(1 - x) < 0.002 && Math.abs(v) < 0.02) break;
  }
  samples[samples.length - 1] = 1;
  const step = Math.max(1, Math.round(samples.length / 48));
  const points = samples.filter((_, i) => i % step === 0 || i === samples.length - 1);
  return {
    easing: `linear(${points.map((p) => +p.toFixed(4)).join(", ")})`,
    duration: Math.round(t * 1000),
  };
}

/** Linear's sidebar collapse spring (`MM`) and section body spring (react-spring tension 2000, friction 100). */
export const SIDEBAR_SPRING = springEasing(420, 38);
export const SECTION_SPRING = springEasing(2000, 100);
