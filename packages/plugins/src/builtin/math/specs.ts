/* Research-plugin specs for Mathematics. */
import type { ParamDefinition } from '@ergalics/plugin-sdk';
import { column, defineSpec, emptyInputWarning, finite, synthetic, type ResearchSpec } from '../shared/researchPlugin';
import { simpson } from '../shared/numericToolbox';
import { bracketAndBisect, gradientDescentTracked, newtonTracked } from '../shared/solvers';

const num = (key: string, en: string, zh: string, value: number, min: number, max: number, step: number): ParamDefinition =>
  ({ key, label: en, labelI18n: { 'zh-CN': zh, 'en-US': en }, type: 'range', min, max, step, value });

// ── MATH-1 optimisation ───────────────────────────────────────────────────
const optimisation = defineSpec({
  id: 'example.math-optimisation', en: 'Numerical Optimisation', zh: '数值优化',
  discipline: 'math',
  desc: ['Unconstrained gradient descent on a quadratic and a one-dimensional bracketed root find.',
    '二次函数的无约束梯度下降与一维区间根求解。'],
  notes: ['Gradient descent updates w ← w − η∇f(w) with a normalised step; bisection brackets a sign change of f and halves the interval each iteration.',
    '梯度下降以归一化步长更新 w ← w − η∇f(w)；二分法在变号区间内每步减半。'],
  benchmarks: ['quadratic-minimum', 'bisection-root'],
  columns: [{ name: 'x', en: 'Probe x', zh: '探测点 x', role: 'x', required: true }],
  sample: [{ x: -2 }, { x: -1 }, { x: 1 }, { x: 2 }],
  generate: (seed) => synthetic(seed, 24, ['x'], (rng) => [(rng() - 0.5) * 8]),
  primaryMetric: 'minimum_w',
  params: [
    num('a', 'Quadratic coefficient a', '二次系数 a', 2, 0.1, 10, 0.1),
    num('b', 'Linear coefficient b', '一次系数 b', -4, -10, 10, 0.1),
    num('c', 'Constant term c', '常数项 c', 1.5, -10, 10, 0.1),
    num('learningRate', 'Learning rate η', '学习率 η', 0.1, 0.001, 2, 0.001),
    num('maxIterations', 'Max iterations', '最大迭代次数', 200, 10, 5000, 10),
    num('tolerance', 'Tolerance', '收敛容差', 1e-8, 1e-14, 1e-3, 1e-12),
    {
      key: 'stepMode', label: 'Step rule', labelI18n: { 'zh-CN': '步长规则', 'en-US': 'Step rule' },
      type: 'select', value: 'plain',
      options: [
        { value: 'plain', label: 'Plain gradient', labelI18n: { 'zh-CN': '普通梯度', 'en-US': 'Plain gradient' } },
        { value: 'normalized', label: 'Normalised gradient', labelI18n: { 'zh-CN': '归一化梯度', 'en-US': 'Normalised gradient' } },
      ],
    },
    {
      key: 'method', label: 'Root method', labelI18n: { 'zh-CN': '求根方法', 'en-US': 'Root method' },
      type: 'select', value: 'bisection',
      options: [
        { value: 'bisection', label: 'Bisection', labelI18n: { 'zh-CN': '二分法', 'en-US': 'Bisection' } },
        { value: 'newton', label: 'Newton (safeguarded)', labelI18n: { 'zh-CN': '牛顿法（带保护）', 'en-US': 'Newton (safeguarded)' } },
      ],
    },
  ],
  run(input) {
    const a = Number(input.params.a ?? 2);
    const b = Number(input.params.b ?? -4);
    const c = Number(input.params.c ?? 1.5);
    const eta = Number(input.params.learningRate ?? 0.1);
    const maxIterations = Math.floor(Number(input.params.maxIterations ?? 200));
    const tolerance = Number(input.params.tolerance ?? 1e-8);
    const method = String(input.params.method ?? 'bisection');
    const stepMode = String(input.params.stepMode ?? 'plain') === 'normalized' ? 'normalized' : 'plain';
    // f(w) = a w² + b w + c, minimum at w* = -b/(2a).
    const f = (x: number) => a * x * x + b * x + c;
    const grad = (w: number[]) => [2 * a * w[0]! + b];
    const descent = gradientDescentTracked(grad, [0], eta, { maxIterations, tolerance, stepMode });
    const rootOutcome = method === 'newton'
      ? newtonTracked(f, (x) => 2 * a * x + b, 0, { maxIterations, tolerance, bracket: [-10, 10] })
      : bracketAndBisect(f, -10, 10, { maxIterations, tolerance });
    const analytic = -b / (2 * a);
    const xs = finite(column(input, 'x'));
    const warnings: Array<[string, string]> = [];
    if (!descent.converged) {
      warnings.push([
        `Gradient descent stopped after ${descent.iterations} iterations without meeting the tolerance (‖∇f‖ = ${descent.finalNorm.toExponential(2)}).`,
        `梯度下降在 ${descent.iterations} 次迭代后仍未满足容差（‖∇f‖ = ${descent.finalNorm.toExponential(2)}）。`,
      ]);
    }
    if (!rootOutcome.converged) {
      warnings.push([
        `The root finder stopped after ${rootOutcome.iterations} iterations without meeting the tolerance.`,
        `求根迭代在 ${rootOutcome.iterations} 次后仍未满足容差。`,
      ]);
    }
    if (rootOutcome.reason === 'no-bracket') {
      warnings.push([
        'The interval [-10, 10] does not bracket a root for these coefficients.',
        '在当前系数下，区间 [-10, 10] 内没有根的变号。',
      ]);
    }
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'minimum_w', en: 'Minimum w', zh: '极小点 w', value: descent.value[0]! },
        { key: 'analytic_min', en: 'Analytic w*', zh: '解析极小点', value: analytic },
        { key: 'min_error', en: 'Error vs analytic', zh: '与解析解误差', value: Math.abs(descent.value[0]! - analytic) },
        { key: 'f_min', en: 'f(w*)', zh: 'f(w*)', value: a * descent.value[0]! ** 2 + b * descent.value[0]! + c },
        { key: 'root', en: 'Bracketed root', zh: '区间根', value: rootOutcome.value },
        { key: 'root_residual', en: 'Root residual', zh: '根残差', value: Math.abs(f(rootOutcome.value)) },
        { key: 'descent_iterations', en: 'Descent iterations', zh: '下降迭代次数', value: descent.iterations },
        { key: 'descent_gradient_norm', en: 'Final ‖∇f‖', zh: '最终梯度范数', value: descent.finalNorm },
        { key: 'root_iterations', en: 'Root iterations', zh: '求根迭代次数', value: rootOutcome.iterations },
        { key: 'discriminant', en: 'Discriminant b²−4ac', zh: '判别式 b²−4ac', value: b * b - 4 * a * c },
        { key: 'converged', en: 'Converged', zh: '是否收敛', value: descent.converged && rootOutcome.converged ? 1 : 0 },
      ],
      series: [{ key: 'curve', en: 'f(x)', zh: 'f(x)', points: xs.map((x) => ({ x, y: f(x) })), kind: 'line' }],
      csv: { baseName: 'math-optimisation', header: ['x', 'f'], rows: xs.map((x) => [x, f(x)]) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

// ── MATH-2 numerical integration / BVP ───────────────────────────────────
const quadrature = defineSpec({
  id: 'example.math-quadrature', en: 'Quadrature & Boundary Value Problems', zh: '数值积分与边值问题',
  discipline: 'math',
  desc: ['Simpson quadrature comparison against the analytic integral and a Poisson BVP solved by finite differences.',
    'Simpson 数值积分与解析解对比，以及有限差分求解 Poisson 边值问题。'],
  notes: ['Simpson’s rule integrates parabolas over pairs of intervals; the 1D Poisson equation u″ = f with u(0)=u(1)=0 is discretised to a tridiagonal system solved by elimination.',
    'Simpson 法则在成对区间上以抛物线积分；一维 Poisson 方程 u″ = f（u(0)=u(1)=0）离散为三对角方程组并用消元求解。'],
  benchmarks: ['simpson-polynomial', 'poisson-finite-difference'],
  columns: [{ name: 'x', en: 'Sample x', zh: '采样点 x', role: 'x', required: true }],
  sample: [{ x: 0 }, { x: 0.25 }, { x: 0.5 }, { x: 0.75 }, { x: 1 }],
  generate: (seed) => synthetic(seed, 20, ['x'], (rng) => [rng()]),
  params: [num('nodes', 'Quadrature nodes', '积分节点数', 21, 5, 101, 2)],
  run(input) {
    const nodes = Math.round(Number(input.params.nodes ?? 21));
    const n = nodes % 2 === 0 ? nodes + 1 : nodes;
    const f = (x: number) => Math.sin(x) + x * x;
    const xs = Array.from({ length: n }, (_, i) => (i / (n - 1)) * Math.PI);
    const dx = Math.PI / (n - 1);
    const numeric = simpson(xs.map(f), dx);
    // ∫₀^π sin x dx = 2, ∫₀^π x² dx = π³/3.
    const analytic = 2 + Math.PI ** 3 / 3;
    // Poisson u'' = -1 on [0,1], u(0)=u(1)=0 → u = x(1-x)/2.
    const m = 9; const h = 1 / (m + 1);
    const A = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => (i === j ? -2 : Math.abs(i - j) === 1 ? 1 : 0)));
    const rhs = new Array<number>(m).fill(-h * h);
    // Thomas algorithm for tridiagonal.
    const cp = new Array<number>(m).fill(0); const dp = new Array<number>(m).fill(0);
    cp[0] = 1 / A[0]![0]!; dp[0] = rhs[0]! * cp[0]!;
    for (let i = 1; i < m; i += 1) {
      cp[i] = 1 / (A[i]![i]! - A[i]![i - 1]! * cp[i - 1]!);
      dp[i] = (rhs[i]! - A[i]![i - 1]! * dp[i - 1]!) * cp[i]!;
    }
    const u = new Array<number>(m).fill(0);
    u[m - 1] = dp[m - 1]!;
    for (let i = m - 2; i >= 0; i -= 1) u[i] = dp[i]! - cp[i]! * u[i + 1]!;
    const exactU = u.map((_, i) => ((i + 1) * h) * (1 - (i + 1) * h) / 2);
    const maxErr = Math.max(...u.map((v, i) => Math.abs(v - exactU[i]!)));
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'numeric_integral', en: 'Simpson integral', zh: 'Simpson 积分', value: numeric },
        { key: 'analytic_integral', en: 'Analytic integral', zh: '解析积分', value: analytic },
        { key: 'integral_error', en: 'Absolute error', zh: '绝对误差', value: Math.abs(numeric - analytic) },
        { key: 'bvp_max_error', en: 'BVP max error', zh: '边值问题最大误差', value: maxErr },
      ],
      series: [
        { key: 'bvp', en: 'Numerical u(x)', zh: '数值 u(x)', points: u.map((v, i) => ({ x: (i + 1) * h, y: v })), kind: 'line' },
        { key: 'exact', en: 'Exact u(x)', zh: '精确 u(x)', points: exactU.map((v, i) => ({ x: (i + 1) * h, y: v })), kind: 'line', color: '#ffd166' },
      ],
      csv: { baseName: 'math-quadrature', header: ['x', 'u_numeric', 'u_exact'], rows: u.map((v, i) => [(i + 1) * h, v, exactU[i]!]) },
    };
  },
});

// ── MATH-4 abstract algebra & combinatorics ───────────────────────────────
const combinatorics = defineSpec({
  id: 'example.math-combinatorics', en: 'Algebra & Combinatorics', zh: '代数与组合',
  discipline: 'math', tier: 'educational',
  desc: ['Binomial coefficients, permutation counts and modular arithmetic tables.',
    '二项式系数、排列计数与模运算表。'],
  notes: ['C(n,k) = n!/(k!(n−k)!) computed by the multiplicative formula to avoid factorial overflow; P(n,k) = n!/(n−k)!.',
    'C(n,k) = n!/(k!(n−k)!) 用乘法公式计算以避免阶乘溢出；P(n,k) = n!/(n−k)!。'],
  benchmarks: ['binomial-symmetry', 'permutation-count', 'modular-table'],
  columns: [{ name: 'k', en: 'k', zh: 'k', role: 'x', required: true }],
  sample: [{ k: 0 }, { k: 1 }, { k: 2 }, { k: 3 }],
  generate: (seed) => synthetic(seed, 60, ['k'], (_, i) => [i]),
  params: [
    num('n', 'Set size n', '集合大小 n', 8, 2, 30, 1),
    num('modulus', 'Modulus m', '模数 m', 7, 2, 50, 1),
  ],
  run(input) {
    const n = Math.round(Number(input.params.n ?? 8));
    const mod = Math.round(Number(input.params.modulus ?? 7));
    const ks = finite(column(input, 'k')).map((v) => Math.min(n, Math.max(0, Math.round(v))));
    const choose = (nn: number, kk: number) => {
      if (kk < 0 || kk > nn) return 0;
      let r = 1;
      for (let i = 1; i <= kk; i += 1) r = r * (nn - kk + i) / i;
      return Math.round(r);
    };
    const binomial = ks.map((k) => choose(n, k));
    const permutations = ks.map((k) => {
      let p = 1;
      for (let i = 0; i < k; i += 1) p *= (n - i);
      return p;
    });
    const modTable = ks.map((k) => k % mod);
    return {
      metrics: [
        { key: 'sum_binomial', en: 'Σ C(n,k)', zh: 'Σ C(n,k)', value: binomial.reduce((s, v) => s + v, 0) },
        { key: 'pow2', en: '2ⁿ', zh: '2ⁿ', value: 2 ** n },
        { key: 'max_perm', en: 'Max P(n,k)', zh: '最大 P(n,k)', value: Math.max(...permutations) },
      ],
      series: [{ key: 'binom', en: 'Binomial C(n,k)', zh: '二项式 C(n,k)', points: ks.map((k, i) => ({ x: k, y: binomial[i]! })), kind: 'bars' }],
      table: { headerEn: ['k', 'C(n,k)', 'P(n,k)', 'k mod m'], headerZh: ['k', 'C(n,k)', 'P(n,k)', 'k mod m'], rows: ks.map((k, i) => [k, binomial[i]!, permutations[i]!, modTable[i]!]) },
      csv: { baseName: 'math-combinatorics', header: ['k', 'choose', 'perm', 'mod'], rows: ks.map((k, i) => [k, binomial[i] ?? '', permutations[i] ?? '', modTable[i] ?? '']) },
    };
  },
});

// ── MATH-3 symbolic & exact arithmetic ───────────────────────────────────
function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a)); let y = Math.abs(Math.round(b));
  while (y > 0) { const r = x % y; x = y; y = r; }
  return x || 1;
}

const symbolic = defineSpec({
  id: 'example.math-symbolic', en: 'Symbolic & Exact Arithmetic', zh: '符号与精确计算',
  discipline: 'math',
  desc: ['Exact rational reduction and polynomial differentiation/integration from coefficient tables.',
    '精确有理数化简及基于系数表的多项式求导与积分。'],
  notes: ['Rational reduction divides numerator and denominator by gcd(p,q) with a sign convention q > 0. Polynomial derivative uses (i+1)aᵢ₊₁, integral uses aᵢ/(i+1), and evaluation uses Horner’s rule.',
    '有理数化简以 gcd(p,q) 约分并约定分母为正；多项式导数用 (i+1)aᵢ₊₁，积分用 aᵢ/(i+1)，求值采用 Horner 法。'],
  benchmarks: ['gcd-rational-reduction', 'polynomial-derivative', 'polynomial-integral', 'horner'],
  columns: [
    { name: 'degree', en: 'Polynomial degree', zh: '多项式次数', role: 'x', required: true },
    { name: 'coefficient', en: 'Coefficient', zh: '系数', role: 'y', required: true },
  ],
  sample: [
    { degree: 0, coefficient: 2 }, { degree: 1, coefficient: -3 },
    { degree: 2, coefficient: 1 }, { degree: 3, coefficient: 0 },
  ],
  generate: (seed) => synthetic(seed, 48, ['degree', 'coefficient'], (rng, i) => [i % 12, Math.round((rng() - 0.5) * 20)]),
  params: [num('x', 'Evaluation x', '求值点 x', 1.5, -10, 10, 0.1)],
  run(input) {
    const degree = finite(column(input, 'degree'));
    const coeffIn = finite(column(input, 'coefficient'));
    // A polynomial of a million terms is not a polynomial, it is a typo:
    // the degree is clamped so the coefficient array stays allocatable.
    const MAX_DEGREE = 1024;
    const rawDeg = degree.length ? Math.max(0, ...degree.map((d) => Math.floor(Math.abs(d)))) : 0;
    const maxDeg = Math.min(MAX_DEGREE, rawDeg);
    const a = new Array<number>(maxDeg + 1).fill(0);
    degree.forEach((d, i) => {
      const k = Math.floor(Math.abs(d));
      if (k <= maxDeg) a[k] = coeffIn[i] ?? 0;
    });
    while (a.length > 1 && Math.abs(a[a.length - 1] ?? 0) < 1e-12) a.pop();
    const deriv = a.slice(1).map((v, i) => v * (i + 1));
    const integral = [0, ...a.map((v, i) => v / (i + 1))];
    const x0 = Number(input.params.x ?? 1.5);
    const horner = (coeffs: number[], x: number): number => coeffs.reduceRight((acc, c) => acc * x + c, 0);
    const p = Math.round(a.reduce((s, v) => s + v, 0) * 1000);
    const q = 1000;
    const g = gcd(p, q);
    const numP = Math.sign(p) * (Math.abs(p) / g);
    const denQ = q / g;
    const xs = Array.from({ length: 60 }, (_, i) => -4 + i / 59 * 8);
    const warnings: Array<[string, string]> = [];
    if (rawDeg > MAX_DEGREE) {
      warnings.push([
        `The degree ${rawDeg} exceeds the ${MAX_DEGREE} limit; the polynomial was truncated.`,
        `次数 ${rawDeg} 超过 ${MAX_DEGREE} 上限，多项式已被截断。`,
      ]);
    }
    return {
      warnings: emptyInputWarning(input.rows.length),
      metrics: [
        { key: 'degree', en: 'Degree', zh: '次数', value: a.length - 1 },
        { key: 'p_of_x', en: 'p(x)', zh: 'p(x)', value: horner(a, x0) },
        { key: "p'_of_x", en: "p'(x)", zh: "p'(x)", value: horner(deriv, x0) },
        { key: 'rational_num', en: 'Reduced numerator', zh: '化简分子', value: numP },
        { key: 'rational_den', en: 'Reduced denominator', zh: '化简分母', value: denQ },
      ],
      table: {
        headerEn: ['Power', 'Coefficient', "Derivative coeff.", 'Integral coeff.'],
        headerZh: ['幂次', '系数', '导数系数', '积分系数'],
        rows: a.map((v, i) => [String(i), v.toFixed(4), (deriv[i - 1] ?? 0).toFixed(4), (integral[i + 1] ?? 0).toFixed(4)]),
      },
      series: [
        { key: 'p', en: 'p(x)', zh: 'p(x)', points: xs.map((v) => ({ x: v, y: horner(a, v) })), kind: 'line' },
        { key: 'dp', en: "p'(x)", zh: "p'(x)", points: xs.map((v) => ({ x: v, y: horner(deriv, v) })), kind: 'line', color: '#ffd166' },
        { key: 'ip', en: '∫p(x)dx', zh: '∫p(x)dx', points: xs.map((v) => ({ x: v, y: horner(integral, v) })), kind: 'line', color: '#5ee6d0' },
      ],
      csv: { baseName: 'math-symbolic', header: ['degree', 'coefficient', 'derivative', 'integral'], rows: a.map((v, i) => [i, v, deriv[i - 1] ?? 0, integral[i + 1] ?? 0]) },
      ...(warnings.length ? { warnings } : {}),
    };
  },
});

export const MATH_SPECS: ResearchSpec[] = [optimisation, quadrature, combinatorics, symbolic];
