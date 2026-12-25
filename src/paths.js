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

/** `path` as seen from the folder `dir`, with "/"; null if it is on another drive or share. */
export function relativePath(dir, path) {
  const share = (p) => /^[\\/]{2}/.test(p);
  const [from, to] = [dir, path].map((p) => p.split(/[\\/]+/).filter(Boolean));
  let same = 0;
  while (same < from.length && same < to.length - 1 && from[same].toLowerCase() === to[same].toLowerCase()) same++;
  if (share(dir) !== share(path) || same < (share(dir) ? 2 : 1)) return null;
  return [...from.slice(same).map(() => '..'), ...to.slice(same)].join('/');
}

/** decodeURIComponent that returns the text unchanged when it isn't valid. */
export function decodeUri(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
