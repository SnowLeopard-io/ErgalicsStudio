import 'studio';

// Z-score normalize temperature, then keep the hottest samples
let df = studio.load('telemetry.csv');
let norm = studio.normalize(df, 'temp', 'zscore');
let hot = studio.filter(norm, 'temp_zscore', '>', 1.5);
hot = studio.sort(hot, 'temp_zscore', 'desc');

print(studio.summary(hot, 'temp_zscore'));
studio.plot('scatter', hot, { x: 'time', y: 'temp_zscore' });
