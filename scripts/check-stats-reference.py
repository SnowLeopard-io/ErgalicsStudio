"""Generate independent reference values from SciPy / statsmodels for CI cross-checks.

The companion Vitest suite (`tests/stats/referenceCrossCheck.test.ts`) compares
the TypeScript science kernels against this JSON when present. In CI, install
`scipy statsmodels` and run this script before Vitest so every numerical kernel
is checked against an external implementation, not just against itself.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import scipy
from scipy import stats

A = [2.3, 4.1, 3.7, 5.2, 4.8, 3.1, 6.0, 4.4, 2.9, 5.5]
B = [1.8, 2.6, 3.2, 2.1, 4.0, 2.9, 3.5, 2.4, 3.0, 2.7]
C = [6.1, 7.3, 5.9, 8.2, 7.0, 6.5, 7.8, 6.8, 7.5, 6.2]
OBS = [[12, 8, 5], [7, 13, 9], [6, 9, 14]]
PVALS = [0.01, 0.02, 0.04, 0.20]

a, b, c = np.array(A), np.array(B), np.array(C)


def pair(value: float | np.floating, pvalue: float | np.floating) -> dict[str, float]:
    return {"statistic": float(value), "pValue": float(pvalue)}


def main() -> None:
    t1 = stats.ttest_1samp(a, 4.0)
    welch = stats.ttest_ind(a, b, equal_var=False)
    pooled = stats.ttest_ind(a, b, equal_var=True)
    paired = stats.ttest_rel(a, b)
    f1 = stats.f_oneway(a, b, c)
    chi2 = stats.chi2_contingency(np.array(OBS), correction=False)
    mw = stats.mannwhitneyu(a, b, alternative="two-sided", method="asymptotic", use_continuity=True)
    pear = stats.pearsonr(a, b)
    spear = stats.spearmanr(a, b)
    jb = stats.jarque_bera(a)
    lev = stats.levene(a, b, center="median")
    tukey = stats.tukey_hsd(a, b, c)

    output: dict[str, object] = {
        "source": f"scipy {scipy.__version__} (numpy {np.__version__})",
        "special": {
            "normalCdf_1_96": float(stats.norm.cdf(1.96)),
            "studentTCdf_2_262_9": float(stats.t.cdf(2.262, 9)),
            "chiSquareSf_3_841_1": float(stats.chi2.sf(3.841, 1)),
            "fSf_3_10_3_20": float(stats.f.sf(3.10, 3, 20)),
            "studentTInv_0_975_9": float(stats.t.ppf(0.975, 9)),
        },
        "tests": {
            "tTestOneSample": pair(t1.statistic, t1.pvalue),
            "tTestWelch": pair(welch.statistic, welch.pvalue),
            "tTestPooled": pair(pooled.statistic, pooled.pvalue),
            "tTestPaired": pair(paired.statistic, paired.pvalue),
            "anovaOneWay": pair(f1.statistic, f1.pvalue),
            "chiSquareIndependence": pair(chi2.statistic, chi2.pvalue),
        },
        "nonparametric": {
            # TS kernel returns the smaller of U1 / U2; SciPy returns U1 only.
            "mannWhitney": {
                "u": float(min(mw.statistic, len(a) * len(b) - mw.statistic)),
                "pValue": float(mw.pvalue),
            },
        },
        "effect": {
            "pearson": float(pear.statistic),
            "spearman": float(spear.statistic),
        },
        "reporting": {
            "jarqueBera": pair(jb.statistic, jb.pvalue),
            "leveneMedian": pair(lev.statistic, lev.pvalue),
        },
        "correction": {},
        "posthoc": {
            "tukey": [
                {"a": f"group{i + 1}", "b": f"group{j + 1}", "pValue": float(tukey.pvalue[i, j])}
                for i in range(3)
                for j in range(i + 1, 3)
            ],
        },
    }

    from statsmodels.stats.multitest import multipletests

    method_map = {
        "bonferroni": "bonferroni",
        "holm": "holm",
        "bh": "fdr_bh",
        "by": "fdr_by",
    }
    for key, method in method_map.items():
        output["correction"][key] = [float(v) for v in multipletests(PVALS, alpha=0.05, method=method)[1]]

    try:
        from statsmodels.stats.stattools import durbin_watson

        output["reporting"]["durbinWatson"] = float(durbin_watson(a))  # type: ignore[arg-type]
    except ImportError:
        pass

    dest = Path(__file__).resolve().parent.parent / "tests" / "stats" / "fixtures" / "scipy-reference.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {dest} ({output['source']})")


if __name__ == "__main__":
    main()
