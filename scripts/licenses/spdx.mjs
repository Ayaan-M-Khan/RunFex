// Licence ids: which ones pass by themselves, how to read an SPDX expression, and what a licence text looks like.

// Permissive licences that ask for no more than keeping the notice. Anything else needs a reviewed entry in overrides.json.
export const PERMISSIVE = new Set(['MIT', 'MIT-0', 'ISC', '0BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', 'Unlicense', 'Zlib', 'CC0-1.0', 'BlueOak-1.0.0', 'Python-2.0', 'BSL-1.0']);
const COPYLEFT = /^(A?GPL|LGPL|MPL|EPL|CDDL|CPL|EUPL|OSL|SSPL|CC-BY-(?:NC-)?SA)/;

// Parses "(MIT OR CC0-1.0) AND ISC" into nested { op, parts } or { id }. Returns null when it can't be read.
export function parseExpression(text) {
  if (typeof text !== 'string') return null;
  const tokens = text.match(/\(|\)|[^\s()]+/g) || [];
  let i = 0;
  const list = (op, next) => {
    const parts = [next()];
    while (tokens[i] === op) { i += 1; parts.push(next()); }
    return parts.length === 1 ? parts[0] : { op, parts };
  };
  const unit = () => {
    const t = tokens[i];
    i += 1;
    if (t === '(') {
      const inner = list('OR', both);
      if (tokens[i] !== ')') throw new Error('open bracket');
      i += 1;
      return inner;
    }
    if (!t || !/^[A-Za-z0-9.+-]+$/.test(t) || /^(AND|OR|WITH)$/.test(t)) throw new Error('not an id');
    if (tokens[i] === 'WITH') { i += 2; return { id: `${t} WITH ${tokens[i - 1]}` }; }
    return { id: t };
  };
  const both = () => list('AND', unit);
  try {
    const tree = list('OR', both);
    return i === tokens.length ? tree : null;
  } catch { return null; }
}
export const expressionIds = (tree) => !tree ? [] : tree.id ? [tree.id] : tree.parts.flatMap(expressionIds);

// 'permissive', 'copyleft', 'unknown' or 'missing'. With OR one permissive choice is enough; with AND every part counts.
export function classify(expression) {
  if (!expression || /^(UNLICENSED|NOASSERTION|NONE)$/i.test(expression) || /^SEE LICEN[CS]E/i.test(expression)) return 'missing';
  const rank = (t) => {
    if (t.id) return PERMISSIVE.has(t.id) ? 0 : COPYLEFT.test(t.id) ? 1 : 2;
    const all = t.parts.map(rank);
    return t.op === 'OR' ? Math.min(...all) : Math.max(...all);
  };
  const tree = parseExpression(expression);
  return tree ? ['permissive', 'copyleft', 'unknown'][rank(tree)] : 'unknown';
}

// The licences a text looks like. Only for spotting metadata that disagrees with the file beside it.
export function detect(text) {
  const t = text.replace(/[\s*/#>]+/g, ' ');
  const found = [];
  const add = (id, re) => { if (re.test(t)) found.push(id); };
  add('Apache-2.0', /Apache License,? Version 2\.0/i);
  add('OFL-1.1', /SIL OPEN FONT LICENSE Version 1\.1/i);
  add('MPL-2.0', /Mozilla Public License,? (Version|v\.) ?2\.0/i);
  add('BlueOak-1.0.0', /Blue Oak Model License/i);
  add('Unlicense', /free and unencumbered software released into the public domain/i);
  add('WTFPL', /DO WHAT THE FUCK YOU WANT/i);
  add('CC0-1.0', /CC0 1\.0 Universal/i);
  add('Python-2.0', /PYTHON SOFTWARE FOUNDATION LICENSE/i);
  add('LGPL', /GNU LESSER GENERAL PUBLIC LICENSE/i);
  add('AGPL', /GNU AFFERO GENERAL PUBLIC LICENSE/i);
  add('GPL', /GNU GENERAL PUBLIC LICENSE Version/i);
  if (/Permission is hereby granted, free of charge/i.test(t)) found.push('MIT');
  if (/Permission to use, copy, modify,? and(?: or)? distribute this software/i.test(t)) found.push(/provided that the above copyright notice/i.test(t) ? 'ISC' : '0BSD');
  if (/Redistribution and use in source and binary forms/i.test(t)) found.push(/Neither the names?|may not be used to endorse/i.test(t) ? 'BSD-3-Clause' : 'BSD-2-Clause');
  return found;
}
