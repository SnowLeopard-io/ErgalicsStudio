import 'studio';

// Deterministic random sample (fixed seed, reproducible)
setSeed(42);
let df = studio.random(1000, 42);

// Bin counts and histogram rendering
print(studio.histogram(df, 'x', 20));
studio.plot('histogram', df, { column: 'x' });
