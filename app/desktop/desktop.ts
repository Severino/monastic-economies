// Desktop app (Tauri) only: importing a data folder. The data build (shared/build-data)
// runs here in the webview; the Rust side (src-tauri/src/lib.rs) reads the folder, saves
// the result in the app's data folder and serves it under the "site" protocol.
import { invoke } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import { fetch as httpFetch } from "@tauri-apps/plugin-http"
import { buildData, type BuildIO, type BuildResult } from "#shared/build-data/build"
import type { BuildIssue } from "#shared/types"

export interface ImportInfo {
    /** the imported folder */
    source: string
    /** ISO time of the import */
    importedAt: string
    stats: BuildResult["stats"]
    images: number
    issues: BuildIssue[]
}

/** what was imported last, or null before the first import */
export const dataInfo = () => invoke<ImportInfo | null>("data_info")

export async function pickFolder(): Promise<string | null> {
    const picked = await open({ directory: true, title: "Choose the data folder" })
    return typeof picked === "string" ? picked : null
}

export class ImportError extends Error {
    constructor(
        message: string,
        public issues: BuildIssue[] = [],
    ) {
        super(message)
    }
}

/**
 * Runs the data build on `source` (a folder with xml/<collection>/*.xml, indices/,
 * images/) and, when no file failed to parse, replaces the imported data with the result.
 */
export async function importFolder(source: string, progress: (message: string) => void): Promise<ImportInfo> {
    const abs = (path: string) => `${source}/${path}`
    const io: BuildIO = {
        read: async (path) => new Uint8Array(await invoke<ArrayBuffer>("read_file", { path: abs(path) })),
        exists: (path) => invoke<boolean>("path_exists", { path: abs(path) }),
        list: (path) => invoke<{ name: string; dir: boolean }[]>("list_dir", { path: abs(path) }),
        fetchText: async (url) => {
            const res = await httpFetch(url, { connectTimeout: 20000, headers: { accept: "application/json" } })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            return res.text()
        },
        cache: {
            get: async (key) => (await invoke<string | null>("cache_get", { key })) ?? undefined,
            set: (key, text) => invoke("cache_set", { key, text }),
        },
        // the Bible that comes with the app, loaded only when the data has Bible references
        bible: async () => (await import("~~/assets/bible.txt?raw")).default,
        progress,
    }
    if (!(await io.list("xml")).some((e) => e.dir))
        throw new ImportError(
            `${source} has no xml/ folder with collections. Choose the folder that contains xml/<collection>/*.xml and indices/.`,
        )
    const result = await buildData(io)
    if (result.fatal)
        throw new ImportError(
            `${result.fatal} file(s) could not be read or parsed. Nothing was imported; fix them and try again.`,
            result.issues,
        )
    progress(result.images.size ? `Saving data and copying ${result.images.size} images` : "Saving data")
    const info: ImportInfo = {
        source,
        importedAt: new Date().toISOString(),
        stats: result.stats,
        images: result.images.size,
        issues: result.issues,
    }
    await invoke("save_import", {
        files: [...result.files].map(([name, data]) => [name, JSON.stringify(data)]),
        images: [...result.images].map(([dest, src]) => [dest, abs(src)]),
        info: JSON.stringify(info),
    })
    return info
}
