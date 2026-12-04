import { convertFileSrc } from "@tauri-apps/api/core"

/**
 * True in the desktop app (`npm run desktop:build`, Tauri): a single-page app that reads
 * the data the user imported, served by the app under the custom "site" protocol.
 */
export const isDesktop = __DESKTOP__

// "site://localhost/" (macOS, Linux) or "http://site.localhost/" (Windows)
const base = () => (isDesktop ? convertFileSrc("", "site") : "/")

/** URL of a file the data build wrote, e.g. "network.json", "facsimiles/<key>.json" */
export const dataUrl = (path: string) => `${base()}data/${path}`

/** URL of a facsimile image (a path below images/) in the desktop app */
export const desktopImageBase = () => `${base()}images/`
