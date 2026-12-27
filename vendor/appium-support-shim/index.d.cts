export interface AppiumLogger {
  debug(...args: unknown[]): void
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
  errorAndThrow(err: unknown): never
}
export declare const logger: { getLogger(prefix?: string): AppiumLogger }
export declare const system: { isWindows(): boolean; isMac(): boolean; isLinux(): boolean }
