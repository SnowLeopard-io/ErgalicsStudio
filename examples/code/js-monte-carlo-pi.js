import 'studio';

// Monte-Carlo estimation of pi: fraction of uniform points in the quarter circle
setSeed(123);
let n = 2000;
let xs = [];
let ys = [];
for (let i of range(n)) {
  xs.push(random01());
  ys.push(random01());
}

let inside = [];
for (let i of range(n)) {
  let hit = xs[i] * xs[i] + ys[i] * ys[i] <= 1.0 ? 1.0 : 0.0;
  inside.push(hit);
}
let pi_est = 4.0 * sum(inside) / n;
print(`pi estimate from ${n} samples: ${pi_est}`);
print(`error: ${Math.abs(pi_est - Math.PI)}`);

// Scatter the samples, color-coded by hit (1) / miss (0)
// studio.random(n, 123) already provides the `x` column (same seed as xs).
let df = studio.random(n, 123);
df = studio.addColumn(df, 'y', ys);
df = studio.addColumn(df, 'inside', inside);
studio.plot('scatter', df, { x: 'x', y: 'y', color: 'inside' });
