import 'studio';

// Load the bundled telemetry dataset and summarize temperature
let df = studio.load('telemetry.csv');
print(studio.summary(df, 'temp'));

// Min-max normalize -> adds a temp_minmax column
let norm = studio.normalize(df, 'temp', 'minmax');
print(studio.summary(norm, 'temp_minmax'));

// Line chart of normalized temperature over time
studio.plot('line', norm, { x: 'time', y: 'temp_minmax' });
