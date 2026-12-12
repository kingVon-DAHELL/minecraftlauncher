'use strict';

/**
 * Parse a Maven coordinate "group:artifact:version[:classifier][@extension]".
 */
function parseCoordinate(name) {
  let ext = 'jar';
  let coord = String(name);
  const at = coord.indexOf('@');
  if (at !== -1) {
    ext = coord.slice(at + 1);
    coord = coord.slice(0, at);
  }
  const parts = coord.split(':');
  if (parts.length < 3) throw new Error(`Invalid maven coordinate: ${name}`);
  const [group, artifact, version, classifier] = parts;
  return { group, artifact, version, classifier: classifier || null, ext };
}

/** Relative path (forward slashes) of a maven artifact inside a repository. */
function mavenPath(name) {
  const { group, artifact, version, classifier, ext } = parseCoordinate(name);
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${ext}`;
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${file}`;
}

/** Key used to detect "the same library" in different versions: group:artifact[:classifier]. */
function libraryKey(name) {
  try {
    const { group, artifact, classifier } = parseCoordinate(name);
    return `${group}:${artifact}${classifier ? `:${classifier}` : ''}`;
  } catch {
    return String(name);
  }
}

function joinUrl(base, rel) {
  if (!base) return null;
  return base.endsWith('/') ? base + rel : `${base}/${rel}`;
}

module.exports = { parseCoordinate, mavenPath, libraryKey, joinUrl };
