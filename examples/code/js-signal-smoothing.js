import 'studio';

// Synthesize a sine wave with noise, then smooth it with a moving average
setSeed(7);
let n = 120;
let signal = [];
let noisy = [];
for (let i of range(n)) {
  let v = 2 * Math.PI * 4 * i / n;
  let s = Math.sin(v);
  let e = (random01() - 0.5) * 0.4;
  signal.push(s);
  noisy.push(s + e);
}

let smoothed = [];
for (let i of range(n)) {
  let lo = Math.max(0, i - 2);
  let hi = Math.min(n, i + 3);
  let acc = 0;
  let cnt = 0;
  for (let j of range(lo, hi)) {
    acc = acc + noisy[j];
    cnt = cnt + 1;
  }
  smoothed.push(acc / cnt);
}

let df = studio.range(0, n, 1);
df = studio.addColumn(df, 'signal', signal);
df = studio.addColumn(df, 'noisy', noisy);
df = studio.addColumn(df, 'smoothed', smoothed);

print(`columns: ${df.column_names()}`);
studio.plot('line', df, { x: 'value', y: 'signal' });
studio.plot('line', df, { x: 'value', y: 'noisy' });
studio.plot('line', df, { x: 'value', y: 'smoothed' });
