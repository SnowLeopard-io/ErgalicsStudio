import { describe, it, expect } from 'vitest';
import { checkBalance } from '@ergalics/sci-kernels/chem/balance';

describe('checkBalance', () => {
  it('accepts a balanced molecular equation', () => {
    const r = checkBalance(
      [{ formula: 'Zn', stoich: 1 }, { formula: 'HCl', stoich: 2 }],
      [{ formula: 'ZnCl2', stoich: 1 }, { formula: 'H2', stoich: 1 }],
    );
    expect(r.ok).toBe(true);
    expect(r.chargeDelta).toBe(0);
  });

  it('rejects an equation that is short of oxygen', () => {
    const r = checkBalance(
      [{ formula: 'H2', stoich: 2 }, { formula: 'O2', stoich: 1 }],
      [{ formula: 'H2O', stoich: 1 }],
    );
    expect(r.ok).toBe(false);
    expect(r.residuals.O).not.toBe(0);
    expect(r.issues.join()).toMatch(/元素不守恒/);
  });

  it('accepts an ionic equation when charge also balances', () => {
    const r = checkBalance(
      [{ formula: 'Fe^3+', stoich: 1 }, { formula: 'OH^-', stoich: 3 }],
      [{ formula: 'Fe(OH)3', stoich: 1 }],
    );
    expect(r.ok).toBe(true);
  });

  it('catches the charge error that element balance alone misses', () => {
    // Fe(OH)3 的原子数正好对上，但 +3 与 −1 不抵消：这就是只查元素会漏掉的错。
    const r = checkBalance(
      [{ formula: 'Fe^3+', stoich: 1 }, { formula: 'OH^-', stoich: 1 }],
      [{ formula: 'Fe(OH)3', stoich: 1 }],
    );
    expect(r.ok).toBe(false);
    expect(r.chargeDelta).toBe(-2); // 生成物 − 反应物 = 0 − (+3 − 1)
    expect(r.issues.join()).toMatch(/电荷不守恒/);
  });

  it('reports an unparseable formula instead of passing it', () => {
    const r = checkBalance([{ formula: 'Qq2', stoich: 1 }], [{ formula: 'Qq2', stoich: 1 }]);
    expect(r.ok).toBe(false);
    expect(r.issues.join()).toMatch(/无法解析/);
  });

  it('rejects non-positive coefficients', () => {
    const r = checkBalance([{ formula: 'H2', stoich: 0 }], [{ formula: 'H2', stoich: 1 }]);
    expect(r.ok).toBe(false);
    expect(r.issues.join()).toMatch(/系数无效/);
  });
});
