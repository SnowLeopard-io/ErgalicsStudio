library(studio)

# Deterministic random sample (fixed seed, reproducible)
set.seed(42)
df <- studio$random(1000, 42)

# Bin counts and histogram rendering
print(studio$histogram(df, 'x', 20))
studio$plot('histogram', df, list(column = 'x'))
