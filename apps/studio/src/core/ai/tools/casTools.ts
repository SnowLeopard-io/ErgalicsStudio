// ==========================================================================
// Agent CAS tool family — exposes the symbolic service as MCP-shaped tools.
// Every call goes through the same JSON Schema validation as other host tools
// and the same worker pool as Notebook / LaTeX / Calculator entries.
// ==========================================================================

import { getCasService } from '@/core/cas';
import type { CasOperation } from '@/core/cas';
import type { RegisteredTool, ToolResult } from './types';
import { textResult } from './types';

const schema: RegisteredTool['definition']['inputSchema'] = {
  type: 'object',
  properties: {
    expression: { type: 'string', description: 'Expression in calculator syntax, e.g. x^2+3x-4=0' },
    variable: { type: 'string', description: 'Symbol to solve for / differentiate (default x)' },
    point: { type: 'string', description: 'Limit point (for cas.limit)' },
  },
  required: ['expression'],
};

function casTool(name: string, op: CasOperation, description: string): RegisteredTool {
  return {
    definition: { name, description, inputSchema: schema, source: 'host' },
    handler: async (args): Promise<ToolResult> => {
      const expression = typeof args.expression === 'string' ? args.expression : '';
      const variable = typeof args.variable === 'string' ? args.variable : 'x';
      try {
        const out = await getCasService().run({
          op,
          expression,
          variable,
          ...(typeof args.point === 'string' ? { point: args.point } : {}),
        });
        return textResult(JSON.stringify({
          expression: out.expression,
          latex: out.latex,
          solutions: out.solutions,
          degraded: out.degraded,
          warnings: out.warnings,
          error: out.error,
        }));
      } catch (err) {
        return textResult(`cas.${op} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
  };
}

export const CAS_HOST_TOOLS: readonly RegisteredTool[] = [
  casTool('cas.simplify', 'simplify', 'Simplify a symbolic expression'),
  casTool('cas.solve', 'solve', 'Solve an algebraic equation for a variable'),
  casTool('cas.integrate', 'integrate', 'Compute an indefinite or definite integral'),
  casTool('cas.toLatex', 'toLatex', 'Convert an expression to LaTeX'),
];
