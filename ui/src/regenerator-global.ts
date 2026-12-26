/*
 * An old copy of regenerator-runtime (bundled by react-inspector, via console-feed) assigns the
 * global regeneratorRuntime, and when the name does not exist yet it falls back to
 * Function('r', 'regeneratorRuntime = r'), a string eval that the Content Security Policy of
 * the app forbids. Declaring the global first makes the plain assignment work.
 */
declare global {
  var regeneratorRuntime: unknown
}

globalThis.regeneratorRuntime ??= undefined

export {}
