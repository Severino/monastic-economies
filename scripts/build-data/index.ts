/**
 * Build step: TEI XML -> JSON in public/data (see shared/build-data/build.ts).
 *
 *   <data>/xml/<collection>/*.xml   charters (collection = folder name, e.g. "fulda")
 *   <data>/indices/*.xml            central index files (persons, places, orgs, relations)
 *   <data>/images/[<collection>/]*  facsimile images named in graphic/@url, copied to public/images
 *   <data>/iiif-cache/              fetched IIIF manifests (facsimile/@sameAs), for offline builds
 *
 * <data> is ./data (git-ignored working data) or the folder given with --data,
 * e.g. --data fixtures for the committed sample data.
 *
 * Data problems are collected in ./build-report.json (not deployed); the build only
 * fails on XML that cannot be parsed. The desktop app runs the same build on an
 * imported folder (app/utils/desktop.ts).
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { buildData, groupWarnings, type BuildIO } from "../../shared/build-data/build"
import { ROOT, dataDir } from "../data-dir"

const DATA = dataDir()
const OUT = join(ROOT, "public", "data")
const IMAGE_OUT = join(ROOT, "public", "images")
const IIIF_CACHE = join(DATA, "iiif-cache")

console.log(`data: ${relative(ROOT, DATA) || DATA}`)

const abs = (path: string) => join(DATA, path)
const io: BuildIO = {
    read: (path) => readFile(abs(path)),
    exists: async (path) => existsSync(abs(path)),
    list: async (path) =>
        existsSync(abs(path))
            ? readdirSync(abs(path), { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() }))
            : [],
    fetchText: async (url) => {
        const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { accept: "application/json" } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.text()
    },
    cache: {
        get: async (key) => (existsSync(join(IIIF_CACHE, key)) ? readFile(join(IIIF_CACHE, key), "utf8") : undefined),
        set: async (key, text) => {
            mkdirSync(IIIF_CACHE, { recursive: true })
            writeFileSync(join(IIIF_CACHE, key), text)
        },
    },
    bible: () => readFile(join(ROOT, "assets", "bible.txt"), "utf8"),
    show: (path) => relative(ROOT, abs(path)).split("\\").join("/"),
}

const result = await buildData(io)
const { issues, stats } = result

// ---- write ----------------------------------------------------------------------
rmSync(OUT, { recursive: true, force: true })
for (const [name, data] of result.files) {
    const file = join(OUT, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(data))
}

// images: copy only what changed (they can be large), drop what is no longer used
const fresh = (src: string, dest: string) => {
    if (!existsSync(dest)) return false
    const a = statSync(src)
    const b = statSync(dest)
    return a.size === b.size && a.mtimeMs <= b.mtimeMs
}
for (const [path, src] of result.images) {
    const dest = join(IMAGE_OUT, path)
    if (fresh(abs(src), dest)) continue
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(abs(src), dest)
}
const prune = (dir: string) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name)
        if (e.isDirectory()) prune(full)
        else if (!result.images.has(relative(IMAGE_OUT, full).split("\\").join("/"))) rmSync(full)
    }
}
prune(IMAGE_OUT)
// kept outside public/ so it is not deployed with the site
const REPORT = join(ROOT, "build-report.json")
writeFileSync(REPORT, JSON.stringify(issues, null, 2))

// ---- summary --------------------------------------------------------------------
const errors = issues.filter((i) => i.level === "error")
const warnings = issues.filter((i) => i.level === "warning")
console.log(
    `index files: ${stats.indexFiles.join(", ") || "none"}\n` +
        `charters: ${stats.charters}, persons: ${stats.persons}, places: ${stats.places}, orgs: ${stats.orgs}, ` +
        `relations: ${stats.relations}, images: ${result.images.size} -> public/images, IIIF manifests: ${stats.manifests} (${stats.facsimiles} with charters)\n` +
        `issues: ${errors.length} error(s), ${warnings.length} warning(s) -> ${REPORT}`,
)
for (const i of errors) console.log(`  [error] ${i.file}: ${i.message}`)
// warnings grouped by kind, with up to 3 examples each
for (const { kind, items } of groupWarnings(issues)) {
    console.log(`  [warning] ${items.length}× ${kind}`)
    for (const w of items.slice(0, 3)) console.log(`      ${w.file}: ${w.message}`)
}
if (result.fatal) {
    console.error(
        `\nBuild failed: ${result.fatal} file(s) could not be read or parsed (see "XML parse error" / "file is empty" above).`,
    )
    process.exit(1)
}
