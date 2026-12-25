// Path helpers. Pure functions, no DOM.

export const MD_RE = /\.(md|markdown|mdown|mkd)$/i;

export const basename = (p) => p.split(/[\\/]/).pop();
export const dirname = (p) => p.replace(/[\\/][^\\/]*$/, '');

export function joinPath(dir, rel) {
  if (/^[a-zA-Z]:[\\/]/.test(rel) || rel.startsWith('\\\\')) return rel;
  const unc = dir.startsWith('\\\\') ? '\\\\' : '';
  const out = [];
  for (const s of (dir + '/' + rel).split(/[\\/]+/)) {
    if (s === '..') out.pop();
    else if (s && s !== '.') out.push(s);
  }
  return unc + out.join('\\');
}
