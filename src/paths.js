// Path helpers. Pure functions, no DOM.

export const MD_RE = /\.(md|markdown|mdown|mkd)$/i;

export const basename = (p) => p.split(/[\\/]/).pop();
export const dirname = (p) => p.replace(/[\\/][^\\/]*$/, '');

export function joinPath(dir, rel) {
  if (/^([a-zA-Z]:[\\/]|[\\/]{2})/.test(rel)) return rel;
  const unc = dir.startsWith('\\\\') ? '\\\\' : '';
  const keep = unc ? 2 : 1; // ".." can't leave the share or the drive
  const out = [];
  for (const s of (dir + '/' + rel).split(/[\\/]+/)) {
    if (s === '..') out.length > keep && out.pop();
    else if (s && s !== '.') out.push(s);
  }
  return unc + out.join('\\');
}

/** decodeURIComponent that returns the text unchanged when it isn't valid. */
export function decodeUri(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
