library(studio)

# Monte-Carlo estimation of pi: fraction of uniform points in the quarter circle
set.seed(123)
n <- 2000
xs <- runif(n)
ys <- runif(n)

inside <- sapply(seq(0, n - 1), function(i) ifelse(xs[[i + 1]] * xs[[i + 1]] + ys[[i + 1]] * ys[[i + 1]] <= 1.0, 1.0, 0.0))
pi_est <- 4.0 * sum(inside) / n
print(sprintf('pi estimate from %d samples: %.4f', n, pi_est))

# Scatter the samples, color-coded by hit (1) / miss (0)
# studio$random(n, 123) already provides the `x` column (same seed as xs).
df <- studio$random(n, 123)
df <- studio$addColumn(df, 'y', ys)
df <- studio$addColumn(df, 'inside', inside)
studio$plot('scatter', df, list(x = 'x', y = 'y', color = 'inside'))
