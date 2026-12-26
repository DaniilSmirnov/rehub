const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

// Segments are decoded separately, so an encoded slash never acts as a separator
// A trailing slash names the same route, as react-router matches it: `/settings/` is `/settings`
const pathSegments = (path: string): string[] =>
  (path.length > 1 ? path.replace(/\/+$/, '') : path).split('/').map(decodeSegment)

/** Compares route paths regardless of how their segments are percent-encoded, e.g. `a:b` and `a%3Ab`, and of a trailing slash */
export const isSamePath = (a: string, b: string): boolean => {
  if (a === b) return true

  const segmentsA = pathSegments(a)
  const segmentsB = pathSegments(b)

  return segmentsA.length === segmentsB.length && segmentsA.every((segment, index) => segment === segmentsB[index])
}
