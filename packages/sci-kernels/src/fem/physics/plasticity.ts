// ==========================================================================
// FEM core — small-strain J2 (von Mises) plasticity with linear isotropic
// hardening: radial return mapping + analytic consistent tangent.
//
// Voigt convention (6 components):
//   strain = [εxx, εyy, εzz, γxy, γyz, γzx]   (engineering shear)
//   stress = [σxx, σyy, σzz, τxy, τyz, τzx]   (tensor shear)
//
// Return mapping (Simo & Hughes):
//   σ^tr = D : (ε − εp_old)
//   s^tr = dev(σ^tr),  q = ‖s^tr‖,  n = s^tr / q
//   f  = q − √(2/3)·σy(εp_old),   σy = σy0 + H·εp_eq
//   if f ≤ 0  → elastic
//   else  Δγ = f / (2μ + ⅔H),  s = (q − 2μΔγ)·n,  εp += Δγ·n,
//         εp_eq += √(2/3)·Δγ,  p unchanged (plastic incompressibility).
//
// The consistent tangent is the exact derivative of the return map:
//   C_ep = K·(I⊗I) + 2μ·a·I_dev + b·(n⊗n),
//   a = 1 − 2μΔγ/q,   b = 2μ·( ⅔H/(2μ + ⅔H) − a ).
// ==========================================================================

export interface J2Material {
  /** Young's modulus. */
  E: number;
  /** Poisson ratio. */
  nu: number;
  /** Initial yield stress σy0. */
  yieldStress: number;
  /** Linear isotropic hardening modulus H = dσy/dεp_eq (0 = perfect plasticity). */
  hardening: number;
}

export interface J2State {
  /** Plastic strain in engineering-shear Voigt (length 6). */
  plasticStrain: Float64Array;
  /** Accumulated equivalent plastic strain. */
  equivalentPlasticStrain: number;
}

export interface J2ReturnResult {
  /** Updated stress in Voigt (length 6). */
  stress: Float64Array;
  /** Updated material state (new object; input is not mutated). */
  state: J2State;
  /** Consistent tangent dσ/dε (6×6, row-major). */
  tangent: Float64Array;
  /** True when plastic flow occurred in this increment. */
  plastic: boolean;
  /** Equivalent plastic strain increment. */
  deltaEquivalentPlasticStrain: number;
}

/** Fresh zero state. */
export function initialJ2State(): J2State {
  return { plasticStrain: new Float64Array(6), equivalentPlasticStrain: 0 };
}

/** Isotropic elastic stiffness (6×6, row-major) for engineering-shear Voigt. */
export function isotropicElasticMatrix(E: number, nu: number): Float64Array {
  const mu = E / (2 * (1 + nu));
  const lambda = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const D = new Float64Array(36);
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) D[i * 6 + j] = lambda + (i === j ? 2 * mu : 0);
    D[i * 6 + i] = lambda + 2 * mu;
  }
  for (let i = 3; i < 6; i += 1) D[i * 6 + i] = mu;
  return D;
}

/** σ = D·ε (Voigt, engineering shear). */
export function elasticStress(D: Float64Array, strain: ArrayLike<number>): Float64Array {
  const s = new Float64Array(6);
  for (let i = 0; i < 6; i += 1) {
    let sum = 0;
    for (let j = 0; j < 6; j += 1) sum += D[i * 6 + j]! * strain[j]!;
    s[i] = sum;
  }
  return s;
}

/**
 * Compute the consistent tangent `C_ep` for the radial-return operator.
 * `n` is the unit deviatoric flow direction in tensor Voigt components,
 * `q` the trial von Mises norm, `dq = 2μΔγ`.
 */
function consistentTangent(
  n: Float64Array,
  K: number,
  mu: number,
  q: number,
  a: number,
  b: number,
): Float64Array {
  // Build column-by-column by applying the tensor operator to each engineering
  // strain basis vector (shear entries correspond to γ = 1, i.e. ε_tensor = ½).
  const C = new Float64Array(36);
  const et = new Float64Array(6);
  for (let col = 0; col < 6; col += 1) {
    et.fill(0);
    if (col < 3) et[col] = 1;
    else et[col] = 0.5;
    const tr = et[0]! + et[1]! + et[2]!;
    // Tensor double contraction n:ε.
    const ndote =
      n[0]! * et[0]! + n[1]! * et[1]! + n[2]! * et[2]! +
      2 * (n[3]! * et[3]! + n[4]! * et[4]! + n[5]! * et[5]!);
    for (let row = 0; row < 6; row += 1) {
      let value: number;
      if (row < 3) {
        const dev = et[row]! - tr / 3;
        value = K * tr + 2 * mu * a * dev + b * ndote * n[row]!;
      } else {
        value = 2 * mu * a * et[row]! + b * ndote * n[row]!;
      }
      C[row * 6 + col] = value;
    }
  }
  void q;
  return C;
}

/**
 * Radial return for one strain increment. Deterministic and path-independent:
 * the result depends only on the previous committed state and the current
 * total strain (the caller supplies the converged strain each increment).
 */
export function j2ReturnMapping(
  material: J2Material,
  strain: ArrayLike<number>,
  previous: J2State,
): J2ReturnResult {
  const { E, nu, yieldStress, hardening } = material;
  const mu = E / (2 * (1 + nu));
  const K = E / (3 * (1 - 2 * nu));
  const D = isotropicElasticMatrix(E, nu);
  const eqpOld = previous.equivalentPlasticStrain;

  // Trial elastic stress from the elastic strain increment.
  const elasticStrain = new Float64Array(6);
  for (let i = 0; i < 6; i += 1) elasticStrain[i] = strain[i]! - previous.plasticStrain[i]!;
  const trial = elasticStress(D, elasticStrain);

  const p = (trial[0]! + trial[1]! + trial[2]!) / 3;
  const s = new Float64Array(6);
  s[0] = trial[0]! - p;
  s[1] = trial[1]! - p;
  s[2] = trial[2]! - p;
  s[3] = trial[3]!;
  s[4] = trial[4]!;
  s[5] = trial[5]!;
  const q = Math.sqrt(
    s[0]! * s[0]! + s[1]! * s[1]! + s[2]! * s[2]! +
      2 * (s[3]! * s[3]! + s[4]! * s[4]! + s[5]! * s[5]!),
  );
  const sigmaY = yieldStress + hardening * eqpOld;
  const yf = q - Math.sqrt(2 / 3) * sigmaY;

  if (yf <= 0 || q < 1e-300) {
    // Elastic step: state unchanged.
    return {
      stress: trial,
      state: {
        plasticStrain: Float64Array.from(previous.plasticStrain),
        equivalentPlasticStrain: eqpOld,
      },
      tangent: D,
      plastic: false,
      deltaEquivalentPlasticStrain: 0,
    };
  }

  const A = 2 * mu + (2 / 3) * hardening;
  const dGamma = yf / A;
  const n = new Float64Array(6);
  for (let i = 0; i < 6; i += 1) n[i] = s[i]! / q;
  const radius = q - 2 * mu * dGamma;
  const stress = new Float64Array(6);
  stress[0] = radius * n[0]! + p;
  stress[1] = radius * n[1]! + p;
  stress[2] = radius * n[2]! + p;
  stress[3] = radius * n[3]!;
  stress[4] = radius * n[4]!;
  stress[5] = radius * n[5]!;

  const plasticStrain = Float64Array.from(previous.plasticStrain);
  for (let i = 0; i < 3; i += 1) plasticStrain[i] = plasticStrain[i]! + dGamma * n[i]!;
  for (let i = 3; i < 6; i += 1) plasticStrain[i] = plasticStrain[i]! + 2 * dGamma * n[i]!;
  const a = 1 - (2 * mu * dGamma) / q;
  const b = 2 * mu * ((2 / 3) * hardening / A - a);
  const tangent = consistentTangent(n, K, mu, q, a, b);

  return {
    stress,
    state: {
      plasticStrain,
      equivalentPlasticStrain: eqpOld + Math.sqrt(2 / 3) * dGamma,
    },
    tangent,
    plastic: true,
    deltaEquivalentPlasticStrain: Math.sqrt(2 / 3) * dGamma,
  };
}

// ---- 1-D uniaxial reference model -----------------------------------------

export interface UniaxialJ2State {
  /** Plastic strain εp (scalar). */
  plasticStrain: number;
  /** Equivalent plastic strain (= |εp| for monotonic uniaxial). */
  equivalentPlasticStrain: number;
  /** Last stress (for reporting). */
  stress: number;
}

export function initialUniaxialState(): UniaxialJ2State {
  return { plasticStrain: 0, equivalentPlasticStrain: 0, stress: 0 };
}

/**
 * Exact bilinear 1-D elastoplastic stress update: linear elastic with slope E
 * up to σy0, then hardening slope E·H/(E+H). Used both as an independent
 * verification of the tensor return map and as a standalone 1-D material.
 */
export function uniaxialJ2Step(
  material: J2Material,
  strain: number,
  previous: UniaxialJ2State,
): { stress: number; state: UniaxialJ2State; tangent: number; plastic: boolean } {
  const { E, yieldStress, hardening } = material;
  const sigmaY = yieldStress + hardening * previous.equivalentPlasticStrain;
  const trial = E * (strain - previous.plasticStrain);
  if (Math.abs(trial) <= sigmaY) {
    return {
      stress: trial,
      state: { ...previous, stress: trial },
      tangent: E,
      plastic: false,
    };
    }
  const sign = Math.sign(trial);
  const dP = (Math.abs(trial) - sigmaY) / (E + hardening);
  const plasticStrain = previous.plasticStrain + sign * dP;
  const stress = E * (strain - plasticStrain);
  return {
    stress,
    state: {
      plasticStrain,
      equivalentPlasticStrain: previous.equivalentPlasticStrain + dP,
      stress,
    },
    tangent: (E * hardening) / (E + hardening),
    plastic: true,
  };
}

/**
 * Build a uniaxial (σ≠0 only in xx) strain state for the 3-D return map by
 * prescribing εxx and solving for the lateral strains that make σyy = σzz = 0
 * (plane-stress-like uniaxial stress). Used to cross-check the tensor model
 * against the exact 1-D solution.
 *
 * With linear elasticity the lateral strain is εyy = εzz = −ν·εxx in the
 * elastic regime; once plastic flow occurs the plastic part is incompressible
 * so the ratio stays −ν total for proportional loading. We therefore solve the
 * uniaxial stress condition by iteration on the tensor return map.
 */
export function uniaxialTensorStress(
  material: J2Material,
  axialStrain: number,
  previous: J2State,
): J2ReturnResult {
  const { E, nu } = material;
  // Fixed-point on the lateral strain such that σyy = σzz = 0.
  let lateral = -nu * axialStrain;
  let result: J2ReturnResult = j2ReturnMapping(material, [axialStrain, lateral, lateral, 0, 0, 0], previous);
  for (let i = 0; i < 60; i += 1) {
    // dσyy/dεyy ≈ E for the diagonal response; Newton on the lateral stress.
    const resid = 0.5 * (result.stress[1]! + result.stress[2]!);
    lateral = lateral - resid / E;
    result = j2ReturnMapping(material, [axialStrain, lateral, lateral, 0, 0, 0], previous);
    if (Math.abs(0.5 * (result.stress[1]! + result.stress[2]!)) < 1e-9 * Math.max(1, Math.abs(result.stress[0]!))) break;
  }
  return result;
}
