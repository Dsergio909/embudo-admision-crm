// Subconjunto de fórmulas de Airtable para filterByFormula. Solo lo que usan los flujos:
//   {Campo}='texto'   {Campo}="texto"   {Campo}=12   LOWER({Campo})='x'   TRIM(...)
//   AND(a, b, ...)   OR(a, b, ...)   NOT(a)   comparaciones = != > < >= <=
// Cualquier otra cosa lanza un error y el simulador responde 422 INVALID_FILTER_BY_FORMULA.

function tokens(texto) {
  const lista = [];
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '{') {
      const fin = texto.indexOf('}', i);
      if (fin < 0) throw new Error('llave sin cerrar');
      lista.push({ t: 'campo', v: texto.slice(i + 1, fin) });
      i = fin + 1;
      continue;
    }
    if (c === "'" || c === '"') {
      let v = '';
      i++;
      while (i < texto.length && texto[i] !== c) {
        if (texto[i] === '\\' && i + 1 < texto.length) { v += texto[i + 1]; i += 2; continue; }
        v += texto[i++];
      }
      if (texto[i] !== c) throw new Error('texto sin cerrar');
      i++;
      lista.push({ t: 'texto', v });
      continue;
    }
    const dos = texto.slice(i, i + 2);
    if (['!=', '>=', '<='].includes(dos)) { lista.push({ t: 'op', v: dos }); i += 2; continue; }
    if ('=<>'.includes(c)) { lista.push({ t: 'op', v: c }); i++; continue; }
    if ('(),'.includes(c)) { lista.push({ t: c }); i++; continue; }
    const num = texto.slice(i).match(/^-?\d+(\.\d+)?/);
    if (num) { lista.push({ t: 'numero', v: Number(num[0]) }); i += num[0].length; continue; }
    const nombre = texto.slice(i).match(/^[A-Z_]+/i);
    if (nombre) { lista.push({ t: 'nombre', v: nombre[0].toUpperCase() }); i += nombre[0].length; continue; }
    throw new Error('carácter inesperado: ' + c);
  }
  return lista;
}

export function compilarFormula(texto) {
  const lista = tokens(texto);
  let p = 0;
  const ver = () => lista[p];
  const tomar = (t) => {
    const tok = lista[p];
    if (!tok || (t && tok.t !== t)) throw new Error('se esperaba ' + t);
    p++;
    return tok;
  };

  function termino() {
    const tok = ver();
    if (!tok) throw new Error('fórmula incompleta');
    if (tok.t === 'campo') { p++; return (fila) => fila(tok.v); }
    if (tok.t === 'texto' || tok.t === 'numero') { p++; return () => tok.v; }
    if (tok.t === 'nombre') {
      p++;
      if (tok.v === 'TRUE' || tok.v === 'FALSE') {
        if (ver()?.t === '(') { tomar('('); tomar(')'); }
        return () => tok.v === 'TRUE';
      }
      tomar('(');
      const args = [];
      if (ver()?.t !== ')') {
        args.push(expresion());
        while (ver()?.t === ',') { tomar(','); args.push(expresion()); }
      }
      tomar(')');
      switch (tok.v) {
        case 'AND': return (f) => args.every((a) => Boolean(a(f)));
        case 'OR': return (f) => args.some((a) => Boolean(a(f)));
        case 'NOT': return (f) => !args[0](f);
        case 'LOWER': return (f) => String(args[0](f) ?? '').toLowerCase();
        case 'UPPER': return (f) => String(args[0](f) ?? '').toUpperCase();
        case 'TRIM': return (f) => String(args[0](f) ?? '').trim();
        default: throw new Error('función no simulada: ' + tok.v);
      }
    }
    if (tok.t === '(') { p++; const e = expresion(); tomar(')'); return e; }
    throw new Error('token inesperado');
  }

  function expresion() {
    const izq = termino();
    const op = ver();
    if (op?.t !== 'op') return izq;
    p++;
    const der = termino();
    const comparar = (a, b) => {
      if (typeof a === 'number' || typeof b === 'number') return [Number(a), Number(b)];
      return [String(a ?? ''), String(b ?? '')];
    };
    return (f) => {
      const [a, b] = comparar(izq(f), der(f));
      switch (op.v) {
        case '=': return a === b;
        case '!=': return a !== b;
        case '>': return a > b;
        case '<': return a < b;
        case '>=': return a >= b;
        case '<=': return a <= b;
        default: return false;
      }
    };
  }

  const raiz = expresion();
  if (p !== lista.length) throw new Error('sobra texto al final de la fórmula');
  return raiz;
}
