import { tl } from '@/i18n';
// ==========================================================================
// Ergalics Studio — declarative domain prompt packs (v2.6 R2.1 / R2.2)
//
// The system prompt stays a fixed base plus an injected domain layer. A pack
// is DATA only: no code, no tool declarations, no execution capability. It is
// signed with the same Ed25519 primitives as plugin packages and audit chains,
// so a marketplace pack can be audited before its text ever reaches a model.
// ==========================================================================

import {
  bytesToHex,
  generateKeyPair,
  getPublicKey,
  hexToBytes,
  sign as ed25519Sign,
  stableStringify,
  utf8Bytes,
  verify as ed25519Verify,
} from '@ergalics/plugin-signing';
import type { Locale } from '@/i18n/types';

export interface LocalizedText {
  zh: string;
  en: string;
}

export type PromptPackSource = 'builtin' | 'user' | 'market';

export interface PromptPackSignature {
  /** Hex Ed25519 public key (the signer's identity). */
  publicKeyHex: string;
  /** Hex signature over the canonical pack content. */
  signatureHex: string;
}

export interface PromptPack {
  /** Discipline id (e.g. `engineering`, `chem`) or a custom namespace. */
  id: string;
  source: PromptPackSource;
  /** Higher wins for the same discipline; user packs outrank built-ins. */
  priority: number;
  label: LocalizedText;
  units: LocalizedText[];
  workflow: LocalizedText[];
  pitfalls: LocalizedText[];
  signature?: PromptPackSignature;
}

export interface PromptPackResolution {
  /** Effective packs, highest priority first. */
  active: PromptPack[];
  /** Human-readable notices when two packs claim the same discipline. */
  conflicts: string[];
}

function pack(
  id: string,
  label: LocalizedText,
  units: LocalizedText[],
  workflow: LocalizedText[],
  pitfalls: LocalizedText[],
): PromptPack {
  return { id, source: 'builtin', priority: 10, label, units, workflow, pitfalls };
}

/** Built-in discipline packs. They never override a user or signed market pack. */
export const BUILTIN_PROMPT_PACKS: readonly PromptPack[] = [
  pack(
    'engineering',
    { zh: '结构与工程', en: 'Structures & engineering' },
    [
      { zh: '长度用 mm、力用 N、应力与弹性模量用 MPa/GPa；同一算例内不得混用 SI 与工程单位。', en: 'Use mm for length, N for force and MPa/GPa for stress and modulus; never mix SI and engineering units in one study.' },
    ],
    [
      { zh: '先查网格质量与边界条件，再求解；给出一阶频率或应力前先做网格收敛性自检。', en: 'Check mesh quality and boundary conditions before solving; verify mesh convergence before reporting a first frequency or stress.' },
    ],
    [
      { zh: '不要把单一网格的结果当作真值；单位换算错误常表现为频率或位移差 1000 倍。', en: 'Do not treat a single-mesh result as truth; a 1000× error in frequency or displacement usually means a unit conversion mistake.' },
    ],
  ),
  pack(
    'physics',
    { zh: '流体与物理场', en: 'Fluids & physical fields' },
    [
      { zh: '速度 m/s、压力 Pa、动力粘度 Pa·s；雷诺数等无量纲量须写明特征长度与速度。', en: 'Use m/s for velocity, Pa for pressure and Pa·s for dynamic viscosity; state the reference length and velocity for every Reynolds number.' },
    ],
    [
      { zh: '先由雷诺数判别流态，再检查残差与网格无关性，最后读取积分量。', en: 'Identify the flow regime from Reynolds number, check residuals and grid independence, then read integrated quantities.' },
    ],
    [
      { zh: '残差下降不代表解已收敛；层流模型用于湍流工况会给出系统性偏差。', en: 'Falling residuals do not prove convergence; a laminar model on a turbulent case gives a systematic bias.' },
    ],
  ),
  pack(
    'chem',
    { zh: '化学', en: 'Chemistry' },
    [
      { zh: '物质的量用 mol、浓度用 mol/L、温度用 K；报告 pH 时说明活度基准。', en: 'Use mol for amount, mol/L for concentration and K for temperature; state the activity basis when reporting pH.' },
    ],
    [
      { zh: '先配平与做物料衡算，再核对热力学一致性，最后比较产率或平衡常数。', en: 'Balance the reaction and close the mass balance, then check thermodynamic consistency before comparing yields or equilibrium constants.' },
    ],
    [
      { zh: '不要把浓度直接当活度；不同酸碱标度下的 pH 不可直接比较。', en: 'Do not equate concentration with activity; pH values on different scales are not directly comparable.' },
    ],
  ),
  pack(
    'env',
    { zh: '环境', en: 'Environment' },
    [
      { zh: '水样用 mg/L、气体用 μg/m³，并写明采样体积与折算条件（标况/工况）。', en: 'Use mg/L for water and μg/m³ for air, always stating the sampling volume and reference conditions.' },
    ],
    [
      { zh: '先确认采样代表性与检出限，再评估不确定度，最后给出达标判定。', en: 'Confirm sampling representativeness and detection limits, then assess uncertainty before a compliance verdict.' },
    ],
    [
      { zh: '低于检出限的值不可按 0 参与均值；体积基准不一致是浓度比较的常见错误。', en: 'Never average below-detection values as zero; inconsistent volume bases are a common concentration-comparison error.' },
    ],
  ),
  pack(
    'materials',
    { zh: '材料', en: 'Materials' },
    [
      { zh: '模量用 GPa、硬度按标尺注明（HV/HB/HRC）；各向异性材料须给出方向。', en: 'Use GPa for modulus, name the hardness scale (HV/HB/HRC) and state the direction for anisotropic materials.' },
    ],
    [
      { zh: '先确认相组成与微观结构，再选本构模型，最后用独立实验验证。', en: 'Confirm phase composition and microstructure, choose a constitutive model, then validate against an independent experiment.' },
    ],
    [
      { zh: '不要把室温单轴数据外推到高温多轴工况；各向同性假设需在报告中显式声明。', en: 'Do not extrapolate room-temperature uniaxial data to hot multiaxial service; state any isotropy assumption explicitly.' },
    ],
  ),
];

/** Higher priority first; equal-priority claims are reported as conflicts. */
export function resolvePromptPacks(options: {
  disciplines: readonly string[];
  custom?: readonly PromptPack[];
  market?: readonly PromptPack[];
}): PromptPackResolution {
  const relevant = new Set(options.disciplines);
  const all = [...(options.custom ?? []), ...(options.market ?? []), ...BUILTIN_PROMPT_PACKS]
    .filter((p) => relevant.has(p.id));
  const conflicts: string[] = [];
  const chosen = new Map<string, PromptPack>();

  for (const candidate of all) {
    const current = chosen.get(candidate.id);
    if (!current) {
      chosen.set(candidate.id, candidate);
    } else if (candidate.priority > current.priority) {
      chosen.set(candidate.id, candidate);
    } else if (candidate.priority === current.priority) {
      conflicts.push(`${candidate.id}: ${current.label.zh} / ${candidate.label.zh}`);
    }
  }

  return {
    active: [...chosen.values()].sort((a, b) => b.priority - a.priority),
    conflicts,
  };
}

/** Render the domain layer (never the base rules). */
export function promptPackSections(locale: Locale, packs: readonly PromptPack[]): string[] {
  const zh = locale === 'zh-CN';
  return packs.flatMap((p) => {
    const label = zh ? p.label.zh : p.label.en;
    const line = (texts: LocalizedText[], prefix: string) => texts.map((item) => `${prefix}${zh ? item.zh : item.en}`);
    return [
      `[${label}]`,
      ...line(p.units, tl(locale, 'prompt.units')),
      ...line(p.workflow, tl(locale, 'prompt.workflow')),
      ...line(p.pitfalls, tl(locale, 'prompt.pitfalls')),
    ];
  });
}

// ---- signature / auditability ---------------------------------------------

/** Canonical bytes covered by the signature; non-semantic fields are excluded. */
export function promptPackContent(pack: PromptPack): string {
  return stableStringify({
    schema: 'ergalics.prompt-pack/1',
    id: pack.id,
    priority: pack.priority,
    label: pack.label,
    units: pack.units,
    workflow: pack.workflow,
    pitfalls: pack.pitfalls,
  });
}

export function signPromptPack(pack: PromptPack, seedHex?: string): PromptPackSignature {
  const seed = seedHex ? hexToBytes(seedHex) : generateKeyPair().seed;
  return {
    publicKeyHex: bytesToHex(getPublicKey(seed)),
    signatureHex: bytesToHex(ed25519Sign(utf8Bytes(promptPackContent(pack)), seed)),
  };
}

export interface PromptPackVerification {
  ok: boolean;
  reason?: 'unsigned' | 'invalid-key' | 'invalid-signature' | 'tampered';
}

export function verifyPromptPack(pack: PromptPack): PromptPackVerification {
  if (!pack.signature) return { ok: false, reason: 'unsigned' };
  try {
    const message = utf8Bytes(promptPackContent(pack));
    const signature = hexToBytes(pack.signature.signatureHex);
    const publicKey = hexToBytes(pack.signature.publicKeyHex);
    return ed25519Verify(message, signature, publicKey)
      ? { ok: true }
      : { ok: false, reason: 'invalid-signature' };
  } catch {
    return { ok: false, reason: 'invalid-key' };
  }
}
