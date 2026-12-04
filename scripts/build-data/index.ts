/**
 * Build step: TEI XML -> JSON in public/data.
 *
 *   <data>/xml/<collection>/*.xml   charters (collection = folder name, e.g. "fulda")
 *   <data>/indices/*.xml            central index files (persons, places, orgs, relations)
 *   <data>/images/[<collection>/]*  facsimile images named in graphic/@url, copied to public/images
 *   <data>/iiif-cache/              fetched IIIF manifests (facsimile/@sameAs), for offline builds
 *
 * <data> is ./data (git-ignored working data) or the folder given with --data,
 * e.g. --data fixtures for the committed sample data.
 *
 * IDs are global across charters, so all index files are merged into one set.
 * Data problems are collected in ./build-report.json (not deployed); the build only
 * fails on XML that cannot be parsed.
 */
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import type {
    Book,
    BuildIssue,
    PersonNetwork,
    CatalogEntry,
    Charter,
    CharterId,
    CharterLink,
    EntityKind,
    Facsimile,
    FacsimilePage,
} from "../../shared/types"
import { parseCharter } from "./charter"
import { canvases, isPaged, loadManifest, normLabel, shortLabel, type Canvas } from "./iiif"
import { createHash } from "node:crypto"
import { emptyIndices, readIndices } from "./indices"
import { attr, descendants, parseXml, type El } from "./tei"
import type { SearchDoc } from "../../shared/search"
import { ROOT, dataDir } from "../data-dir"

const DATA = dataDir()
const XML_DIR = join(DATA, "xml")
const INDEX_DIR = join(DATA, "indices")
const IMAGE_DIR = join(DATA, "images")
const OUT = join(ROOT, "public", "data")
const IMAGE_OUT = join(ROOT, "public", "images")

console.log(`data: ${relative(ROOT, DATA) || DATA}`)
const issues: BuildIssue[] = []
let fatal = 0 // files that could not be read or parsed

function load(file: string): El | undefined {
    const fail = (message: string) => {
        issues.push({ level: "error", file: rel(file), message })
        fatal++
        return undefined
    }
    let xml: string
    try {
        xml = readXml(file)
    } catch (e) {
        return fail(`cannot read file: ${(e as Error).message}`)
    }
    if (!xml.trim()) return fail("file is empty")

    const errors: string[] = []
    let doc
    try {
        // xmldom reports some errors via onError and throws on fatal ones
        doc = parseXml(xml, (m) => errors.push(m))
    } catch (e) {
        errors.push((e as Error).message)
    }
    if (errors.length || !doc?.documentElement) {
        if (!errors.length) errors.push("no root element")
        const msgs = [...new Set(errors.map((m) => m.split("\n")[0].trim()))]
        const hint = msgs.some((m) => /root element/.test(m))
            ? " (file does not start with an XML element: not XML, or wrong encoding?)"
            : ""
        return fail("XML parse error: " + msgs.join("; ") + hint)
    }
    return doc.documentElement as unknown as El
}

/** Reads UTF-8 (with or without BOM) and UTF-16 files (as saved by some Windows editors). */
function readXml(file: string): string {
    const buf = readFileSync(file)
    if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le")
    if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString("utf16le")
    const s = buf.toString("utf8")
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

const rel = (f: string) => relative(ROOT, f)
const xmlBase = (el: El) =>
    el.getAttributeNS("http://www.w3.org/XML/1998/namespace", "base") ?? el.getAttribute("xml:base") ?? undefined
const xmlFiles = (dir: string) =>
    existsSync(dir)
        ? readdirSync(dir)
              .filter((f) => f.endsWith(".xml"))
              .sort()
              .map((f) => join(dir, f))
        : []

// ---- 1. indices ---------------------------------------------------------------
// Index files are read from <data>/indices and from every file a charter links
// to (xi:include/@href, text/@xml:base), e.g. ../fulda-indices.xml.
const idx = emptyIndices()
const indexFiles = new Set<string>()
const missingIndexFiles = new Map<string, Set<string>>()

function loadIndexFile(f: string) {
    const key = resolve(f)
    if (indexFiles.has(key)) return
    indexFiles.add(key)
    const root = load(f)
    if (root) readIndices(root, idx, (m) => issues.push({ level: "warning", file: rel(f), message: m }))
}

function loadLinkedIndices(tei: El, charterFile: string) {
    const hrefs = [
        ...descendants(tei, "include").map((el) => attr(el, "href")),
        ...descendants(tei, "text").map((el) => xmlBase(el)),
    ].filter((h): h is string => !!h && /\.xml$/i.test(h) && !/^[a-z]+:/i.test(h))
    for (const href of new Set(hrefs)) {
        const f = resolve(dirname(charterFile), href)
        if (existsSync(f)) loadIndexFile(f)
        else {
            if (!missingIndexFiles.has(f)) missingIndexFiles.set(f, new Set())
            missingIndexFiles.get(f)!.add(rel(charterFile))
        }
    }
}

for (const f of xmlFiles(INDEX_DIR)) loadIndexFile(f)

// ---- 2. charters --------------------------------------------------------------
const charters: Charter[] = []
const charterFiles = new Map<string, string>() // charter id -> XML file (relative)
const collections = existsSync(XML_DIR)
    ? readdirSync(XML_DIR, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
    : []

for (const collection of collections) {
    for (const f of xmlFiles(join(XML_DIR, collection))) {
        const tei = load(f)
        if (!tei) continue
        loadLinkedIndices(tei, f)
        // charters may also carry their own standOff index blocks
        readIndices(tei, idx, (m) => issues.push({ level: "warning", file: rel(f), message: m }))
        const id = `${collection}-${basename(f, ".xml")}`
        charterFiles.set(id, rel(f))
        charters.push(
            parseCharter(tei, {
                file: rel(f),
                collection,
                id,
                issue: (level, message) => issues.push({ level, file: rel(f), message }),
            }),
        )
    }
}
charters.sort((a, b) => a.id.localeCompare(b.id))

for (const [f, from] of missingIndexFiles)
    issues.push({
        level: "warning",
        file: rel(f),
        message: `index file linked from ${from.size} charter(s) (e.g. ${[...from][0]}) does not exist`,
    })
if (!indexFiles.size)
    issues.push({
        level: "error",
        file: "-",
        message: `no index file found: put it into ${rel(INDEX_DIR)}/ or where the charters link to it (xi:include / xml:base)`,
    })
else if (!idx.persons.size)
    issues.push({
        level: "error",
        file: "-",
        message: `index files contain no <person> elements: ${[...indexFiles].map(rel).join(", ")}`,
    })

// ---- 3. resolve mentions, back references -------------------------------------
const kindOf = (ref: string): EntityKind =>
    idx.persons.has(ref) ? "person" : idx.places.has(ref) ? "place" : idx.orgs.has(ref) ? "org" : "unresolved"

function link(list: CharterLink[], id: string, role?: string) {
    let l = list.find((x) => x.id === id)
    if (!l) list.push((l = { id, roles: [] }))
    if (role && !l.roles.includes(role)) l.roles.push(role)
}

const unresolved = new Map<string, Set<string>>()
for (const c of charters) {
    for (const m of c.mentions) {
        m.kind = kindOf(m.ref)
        const target =
            m.kind === "person"
                ? idx.persons.get(m.ref)
                : m.kind === "place"
                  ? idx.places.get(m.ref)
                  : idx.orgs.get(m.ref)
        if (target) link(target.charters, c.id, m.role)
        else {
            if (!unresolved.has(m.ref)) unresolved.set(m.ref, new Set())
            unresolved.get(m.ref)!.add(c.id)
        }
    }
}
for (const [ref, ids] of unresolved)
    issues.push({
        level: "warning",
        file: "-",
        message: `reference "${ref}" not found in any index (${[...ids].join(", ")})`,
    })

// ---- 4. derived collections ----------------------------------------------------
const uniq = <T>(a: T[]) => [...new Set(a)]
const catalog: CatalogEntry[] = charters.map((c) => ({
    id: c.id,
    title: c.title,
    number: c.number,
    collection: c.collection,
    bookId: c.bookId,
    date: c.date,
    persons: uniq(c.mentions.filter((m) => m.kind === "person").map((m) => m.ref)),
    places: uniq(c.mentions.filter((m) => m.kind === "place").map((m) => m.ref)),
    orgs: uniq(c.mentions.filter((m) => m.kind === "org").map((m) => m.ref)),
    actionTypes: uniq(c.actions.flatMap((a) => a.types)),
    issuers: uniq(c.mentions.filter((m) => m.role === "issuer").map((m) => m.ref)),
}))

const books = new Map<string, Book>()
for (const c of charters) {
    if (!books.has(c.bookId)) books.set(c.bookId, { id: c.bookId, idno: c.bookId, charters: [] })
    books.get(c.bookId)!.charters.push(c.id)
}

// co-occurrence edges for the network view
const cooc = new Map<string, { source: string; target: string; charters: string[] }>()
for (const e of catalog) {
    const ps = [...e.persons].sort()
    for (let i = 0; i < ps.length; i++)
        for (let j = i + 1; j < ps.length; j++) {
            const k = `${ps[i]}|${ps[j]}`
            if (!cooc.has(k)) cooc.set(k, { source: ps[i], target: ps[j], charters: [] })
            cooc.get(k)!.charters.push(e.id)
        }
}

const geojson = {
    type: "FeatureCollection",
    features: [...idx.places.values()]
        .filter((p) => p.coords)
        .map((p) => ({
            type: "Feature",
            id: p.id,
            geometry: { type: "Point", coordinates: p.coords },
            properties: {
                id: p.id,
                name: p.names[0]?.name ?? p.id,
                types: p.types.join(" "),
                charters: p.charters.length,
            },
        })),
}

const personName = (id: string) => idx.persons.get(id)?.name ?? ""
const placeName = (id: string) => idx.places.get(id)?.names[0]?.name ?? ""
const search: SearchDoc[] = charters.map((c) => ({
    id: c.id,
    title: c.title,
    text: c.plainText,
    persons: catalog
        .find((e) => e.id === c.id)!
        .persons.map(personName)
        .join(" "),
    places: catalog
        .find((e) => e.id === c.id)!
        .places.map(placeName)
        .join(" "),
}))

/** Compact person-to-person network for the graph view (fetched in the browser, any depth). */
function personNetwork(): PersonNetwork {
    const isPerson = (id: string) => idx.persons.has(id)
    const relations: PersonNetwork["relations"] = []
    for (const r of idx.relations) {
        const mutual = (r.mutual ?? []).filter(isPerson)
        for (let i = 0; i < mutual.length; i++)
            for (let j = i + 1; j < mutual.length; j++) relations.push([mutual[i], mutual[j], r.name, 0])
        for (const a of (r.active ?? []).filter(isPerson))
            for (const p of (r.passive ?? []).filter(isPerson)) if (a !== p) relations.push([a, p, r.name, 1])
    }
    return { edges: [...cooc.values()].map((e) => [e.source, e.target, e.charters.length]), relations }
}

// ---- 5. IIIF manifests ------------------------------------------------------------
// facsimile/@sameAs: a manifest URL (fetched, cached in <data>/iiif-cache/ for offline
// builds) or a file path relative to the charter. Pages that name no IIIF service
// themselves get the one of their canvas (surface/@sameAs, else matched by label).
const IIIF_CACHE = join(DATA, "iiif-cache")
const manifests = new Map<string, Promise<Canvas[] | null>>()
const pagedManifests = new Set<string>()
const manifestKey = (ref: string, file: string) => (/^https?:/i.test(ref) ? ref : resolve(ROOT, dirname(file), ref))
const charterManifest = new Map<CharterId, string>() // charter -> manifest key
function manifestCanvases(ref: string, file: string): Promise<Canvas[] | null> {
    const key = manifestKey(ref, file)
    let loaded = manifests.get(key)
    if (!loaded) {
        loaded = loadManifest(key, IIIF_CACHE).then(({ manifest, note, error }) => {
            if (note) issues.push({ level: "warning", file, message: `IIIF manifest ${ref} ${note}` })
            if (error) issues.push({ level: "warning", file, message: `IIIF manifest ${ref} ${error}` })
            if (manifest && isPaged(manifest)) pagedManifests.add(key)
            return manifest ? canvases(manifest) : null
        })
        manifests.set(key, loaded)
    }
    return loaded
}
for (const c of charters) {
    for (const p of c.pages) {
        if (!p.manifest) continue
        const file = charterFiles.get(c.id) ?? c.id
        const list = await manifestCanvases(p.manifest, file)
        if (list) charterManifest.set(c.id, manifestKey(p.manifest, file))
        if (p.iiif) continue
        if (!list) continue
        const canvas = p.canvas
            ? list.find((v) => v.id === p.canvas)
            : list.find((v) => normLabel(v.label) === normLabel(p.label))
        if (!canvas) {
            issues.push({
                level: "warning",
                file,
                message: p.canvas
                    ? `canvas ${p.canvas} (page ${p.label}) not in IIIF manifest ${p.manifest}`
                    : `no canvas labelled "${p.label}" in IIIF manifest ${p.manifest}`,
            })
            continue
        }
        p.canvas = canvas.id
        // a local manifest path means nothing in the browser
        if (!/^https?:/i.test(p.manifest)) delete p.manifest
        if (canvas.service) p.iiif = canvas.service + "/info.json"
        else if (canvas.image && !p.image) p.image = canvas.image
    }
}

// whole manuscripts: every canvas of a manifest, with the charters on it, so the viewer
// can page through the whole book (public/data/facsimiles/<key>.json)
const facsimiles = new Map<string, Facsimile>() // file key -> page list
for (const [key, loaded] of manifests) {
    const list = await loaded
    const users = charters.filter((c) => charterManifest.get(c.id) === key)
    if (!list?.length || !users.length) continue
    const fileKey = createHash("sha1").update(key).digest("hex").slice(0, 12)
    const seen = new Set<string>()
    const pages: FacsimilePage[] = list.map((canvas, i) => {
        const on = users.filter((c) => c.pages.some((p) => p.canvas === canvas.id))
        let label = on[0]?.pages.find((p) => p.canvas === canvas.id)?.label || shortLabel(canvas.label) || String(i + 1)
        if (seen.has(label)) label = `${label} (${i + 1})`
        seen.add(label)
        const page: FacsimilePage = {
            label,
            charters: on.map((c) => ({ id: c.id, collection: c.collection, number: c.number, title: c.title })),
        }
        if (canvas.service) page.iiif = canvas.service + "/info.json"
        else if (canvas.image) page.image = canvas.image
        // the manifest's own thumbnail, else a small rendition from the image service
        const thumb = canvas.thumb ?? (canvas.service ? `${canvas.service}/full/,160/0/default.jpg` : canvas.image)
        if (thumb) page.thumb = thumb
        if (canvas.single) page.single = true
        return page
    })
    facsimiles.set(fileKey, pagedManifests.has(key) ? { paged: true, pages } : { pages })
    for (const c of users) {
        c.facsimile = fileKey
        // every page of the manuscript without a transcription in this charter is listed in the
        // transcript: before the charter's next transcribed page, or after its last one
        let run: string[] = []
        list.forEach((canvas, i) => {
            const own = c.pages.find((p) => p.canvas === canvas.id)
            if (!own) return run.push(pages[i]!.label)
            if (run.length) own.gapBefore = run
            run = []
        })
        if (run.length) c.gapAfter = run
    }
}

// without a manifest: folios between two pages of the charter, from labels like "3r" / "4v"
const folio = (label: string) => {
    const m = /^(\d+)([rv])$/i.exec(label.trim())
    return m ? Number(m[1]) * 2 + (m[2]!.toLowerCase() === "v" ? 1 : 0) : null
}
for (const c of charters) {
    if (c.facsimile) continue
    for (let k = 1; k < c.pages.length; k++) {
        const i = folio(c.pages[k - 1]!.label)
        const j = folio(c.pages[k]!.label)
        if (i === null || j === null || j <= i + 1 || j - i > 1000) continue
        const missing: string[] = []
        for (let f = i + 1; f < j; f++) missing.push(`${Math.floor(f / 2)}${f % 2 ? "v" : "r"}`)
        c.pages[k]!.gapBefore = missing
    }
}

// ---- 6. facsimile images ---------------------------------------------------------
// graphic/@url is a file name ("2v.jpg"). It is looked up in <data>/images/<collection>/
// first (page names repeat across collections), then in <data>/images/. Found files are
// copied to public/images/ and page.image becomes the path below /images/.
// Full URLs (http…, IIIF) are left as they are.
const images = new Map<string, string>() // public path -> source file
for (const c of charters) {
    for (const p of c.pages) {
        if (!p.image || /^[a-z][a-z0-9+.-]*:/i.test(p.image) || p.image.startsWith("/")) continue
        const found = [join(c.collection, p.image), p.image].find((r) => existsSync(join(IMAGE_DIR, r)))
        if (!found) {
            issues.push({
                level: "warning",
                file: charterFiles.get(c.id) ?? c.id,
                message: `image "${p.image}" (page ${p.label}) not found in ${rel(IMAGE_DIR)}/${c.collection}/ or ${rel(IMAGE_DIR)}/`,
            })
            continue
        }
        p.image = found.split("\\").join("/")
        images.set(p.image, join(IMAGE_DIR, found))
    }
}

// ---- 7. write -------------------------------------------------------------------
rmSync(OUT, { recursive: true, force: true })
mkdirSync(join(OUT, "charters"), { recursive: true })
const write = (name: string, data: unknown) => writeFileSync(join(OUT, name), JSON.stringify(data))

for (const c of charters) write(`charters/${c.id}.json`, c)
write("catalog.json", catalog)
write("persons.json", [...idx.persons.values()])
write("places.json", [...idx.places.values()])
write("orgs.json", [...idx.orgs.values()])
write("relations.json", { explicit: idx.relations, cooccurrence: [...cooc.values()] })
write("network.json", personNetwork())
write("books.json", [...books.values()])
write("places.geojson", geojson)
// title, reading text and entity names per charter, for the catalog search (loaded lazily)
write("search.json", search)
// whole manuscripts (IIIF manifests) for paging through the book, fetched by the viewer
if (facsimiles.size) mkdirSync(join(OUT, "facsimiles"))
for (const [key, f] of facsimiles) write(`facsimiles/${key}.json`, f)

// images: copy only what changed (they can be large), drop what is no longer used
const fresh = (src: string, dest: string) => {
    if (!existsSync(dest)) return false
    const a = statSync(src)
    const b = statSync(dest)
    return a.size === b.size && a.mtimeMs <= b.mtimeMs
}
for (const [path, src] of images) {
    const dest = join(IMAGE_OUT, path)
    if (fresh(src, dest)) continue
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(src, dest)
}
const prune = (dir: string) => {
    if (!existsSync(dir)) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, e.name)
        if (e.isDirectory()) prune(full)
        else if (!images.has(relative(IMAGE_OUT, full).split("\\").join("/"))) rmSync(full)
    }
}
prune(IMAGE_OUT)
// kept outside public/ so it is not deployed with the site
const REPORT = join(ROOT, "build-report.json")
writeFileSync(REPORT, JSON.stringify(issues, null, 2))

const errors = issues.filter((i) => i.level === "error")
const warnings = issues.filter((i) => i.level === "warning")
console.log(
    `index files: ${[...indexFiles].map(rel).join(", ") || "none"}\n` +
        `charters: ${charters.length}, persons: ${idx.persons.size}, places: ${idx.places.size}, orgs: ${idx.orgs.size}, ` +
        `relations: ${idx.relations.length}, images: ${images.size} -> public/images, IIIF manifests: ${manifests.size} (${facsimiles.size} with charters)\n` +
        `issues: ${errors.length} error(s), ${warnings.length} warning(s) -> ${REPORT}`,
)
for (const i of errors) console.log(`  [error] ${i.file}: ${i.message}`)
// warnings grouped by kind (quoted values replaced), with up to 3 examples each
const groups = new Map<string, BuildIssue[]>()
for (const w of warnings) {
    const k = w.message.replace(/"[^"]*"/g, '"…"').replace(/\(.*\)$/, "")
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(w)
}
for (const [k, ws] of groups) {
    console.log(`  [warning] ${ws.length}× ${k}`)
    for (const w of ws.slice(0, 3)) console.log(`      ${w.file}: ${w.message}`)
}
if (fatal) {
    console.error(
        `\nBuild failed: ${fatal} file(s) could not be read or parsed (see "XML parse error" / "file is empty" above).`,
    )
    process.exit(1)
}
