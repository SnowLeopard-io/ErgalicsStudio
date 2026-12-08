// ==========================================================================
// SymPy bridge source executed inside the CAS worker. The host sends an
// expression AST (never arbitrary Python or expression text), so no eval of
// user input happens anywhere in the interpreter.
// ==========================================================================

export const PY_CAS_SOURCE = String.raw`
import json
import sympy as sp

_FUNCS = {
    'sin': sp.sin, 'cos': sp.cos, 'tan': sp.tan,
    'asin': sp.asin, 'acos': sp.acos, 'atan': sp.atan,
    'sinh': sp.sinh, 'cosh': sp.cosh, 'tanh': sp.tanh,
    'exp': sp.exp, 'log': sp.log, 'ln': sp.log,
    'sqrt': sp.sqrt, 'abs': sp.Abs, 'floor': sp.floor,
    'ceil': sp.ceiling, 'sign': sp.sign,
}

def build(node, symbols):
    t = node['type']
    if t == 'num':
        return sp.Float(node['value']) if '.' in str(node['value']) else sp.Integer(int(node['value']))
    if t == 'sym':
        name = node['name']
        if name == 'pi':
            return sp.pi
        if name == 'E':
            return sp.E
        return symbols.setdefault(name, sp.Symbol(name, real=True))
    if t == 'unary':
        a = build(node['arg'], symbols)
        return -a if node['op'] == '-' else a
    if t == 'call':
        fn = _FUNCS.get(node['name'])
        if fn is None:
            raise ValueError('function not allowed: ' + str(node['name']))
        return fn(*[build(a, symbols) for a in node['args']])
    if t == 'binary':
        left = build(node['left'], symbols)
        right = build(node['right'], symbols)
        op = node['op']
        if op == '+': return left + right
        if op == '-': return left - right
        if op == '*': return left * right
        if op == '/': return left / right
        if op == '^': return left ** right
    raise ValueError('unknown AST node: ' + str(t))

def render(expr):
    return {'expression': sp.sstr(expr), 'latex': sp.latex(expr)}

def cas_run(req):
    symbols = {}
    ast = req.get('ast')
    if ast is None:
        raise ValueError('missing expression AST')
    expr = build(ast, symbols)
    var_name = req.get('variable') or 'x'
    var = symbols.setdefault(var_name, sp.Symbol(var_name, real=True))
    op = req['op']
    max_chars = int(req.get('maxOutputChars') or 4000)

    if op == 'simplify':
        out = render(sp.simplify(expr))
    elif op == 'expand':
        out = render(sp.expand(expr))
    elif op == 'factor':
        out = render(sp.factor(expr))
    elif op == 'toLatex':
        out = render(expr)
    elif op == 'diff':
        out = render(sp.diff(expr, var))
    elif op == 'integrate':
        if req.get('lower') is not None and req.get('upper') is not None:
            lo = build(req['lowerAst'], symbols) if req.get('lowerAst') else sp.sympify(req['lower'])
            hi = build(req['upperAst'], symbols) if req.get('upperAst') else sp.sympify(req['upper'])
            out = render(sp.integrate(expr, (var, lo, hi)))
        else:
            out = render(sp.integrate(expr, var))
    elif op == 'solve':
        rhs_ast = req.get('rhsAst')
        rhs = build(rhs_ast, symbols) if rhs_ast else sp.Integer(0)
        sols = sp.solve(sp.Eq(expr, rhs), var)
        out = {
            'expression': '; '.join(sp.sstr(s) for s in sols),
            'latex': '; '.join(sp.latex(s) for s in sols),
            'solutions': [sp.sstr(s) for s in sols],
        }
    elif op == 'series':
        out = render(sp.series(expr, var, 0, int(req.get('order') or 6)).removeO())
    elif op == 'limit':
        point = build(req['pointAst'], symbols) if req.get('pointAst') else sp.sympify(req.get('point') or '0')
        out = render(sp.limit(expr, var, point))
    else:
        raise ValueError('unsupported CAS operation: ' + str(op))

    text = out.get('expression', '') + out.get('latex', '')
    if len(text) > max_chars:
        raise OverflowError('symbolic output too large')
    return out
`;
