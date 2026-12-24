library(studio)

# Z-score normalize temperature, then keep the hottest samples
df <- studio$load('telemetry.csv')
norm <- studio$normalize(df, 'temp', 'zscore')
hot <- studio$filter(norm, 'temp_zscore', '>', 1.5)
hot <- studio$sort(hot, 'temp_zscore', 'desc')

print(studio$summary(hot, 'temp_zscore'))
studio$plot('scatter', hot, list(x = 'time', y = 'temp_zscore'))
