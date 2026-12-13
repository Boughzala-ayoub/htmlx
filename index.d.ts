/** HTMLX state consists of JSON values. Objects and arrays returned by get are frozen. */
export type HTMLXValue = string | number | boolean | null
  | readonly HTMLXValue[] | { readonly [key: string]: HTMLXValue }

// Server-only TypeScript projects may have no DOM library.
type HostElement = typeof globalThis extends { Element: { prototype: infer E } } ? E : never

export interface HTMLXApi {
  start(): void
  stop(): void
  get(element: HostElement, path: string): HTMLXValue | undefined
  set(element: HostElement, path: string, value: HTMLXValue): void
  navigate(path: string, options?: { replace?: boolean }): boolean
}

declare global {
  var HTMLX: HTMLXApi
  interface Window {
    HTMLX: HTMLXApi
  }
}
