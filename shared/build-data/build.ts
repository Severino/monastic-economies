/**
 * The data build: TEI XML -> the JSON the site reads. Used by the Node script
 * (scripts/build-data, writes public/data) and by the desktop app (imports a folder).
 *
 *   xml/<collection>/*.xml   charters (collection = folder name, e.g. "fulda")
 *   indices/*.xml            central index files (persons, places, orgs, relations)
 *   images/[<collection>/]*  facsimile images named in graphic/@url
 *
 * File access goes through `BuildIO`, with "/"-separated paths relative to the data
 * folder, so this module runs in Node and in a browser alike.
 *
 * IDs are global across charters, so all index files are merged into one set.
 * Data problems are collected in `issues`; only XML that cannot be read or parsed
 * counts as `fatal`.
 */
import type {
    Book,
    BuildIssue,
    CatalogEntry,
    Charter,
    CharterId,
    CharterLink,
    EntityKind,
    Facsimile,
    FacsimilePage,
    PersonNetwork,
} from "../types"
import type { SearchDoc } from "../search"
import { BibleLookup, hasBibleRefs, markBibleRefs, parseBible } from "./bible"
import { parseCharter } from "./charter"
import { CharterRefResolver } from "./charter-refs"
import { canvases, isPaged, normLabel, shortLabel, type Canvas } from "./iiif"
import { emptyIndices, readIndices } from "./indices"
import { basename, dirname, join } from "./paths"
import { attr, descendants, parseXml, type El } from "./tei"

export interface BuildIO {
    /** a file's bytes; path relative to the data folder ("/"-separated, may start with "../") */
    read(path: string): Promise<Uint8Array>
    exists(path: string): Promise<boolean>
    /** a folder's entries, [] when it does not exist */
    list(path: string): Promise<{ name: string; dir: boolean }[]>
    /** fetches a URL as text (IIIF manifests); throws on failure */
    fetchText(url: string): Promise<string>
    /** copies of fetched manifests, so a build works offline */
    cache: {
        get(key: string): Promise<string | undefined>
        set(key: string, text: string): Promise<void>
    }
    /** the Bible text for verse lookups (assets/bible.txt), used when the data folder has no bible.txt */
    bible?(): Promise<string | undefined>
    /** how a data path appears in messages and in charter.file (default: as it is) */
    show?(path: string): string
    /** progress messages */
    progress?(message: string): void
}

export interface BuildResult {
    /** output files below data/, e.g. "catalog.json", "charters/fulda-001.json" */
    files: Map<string, unknown>
    /** facsimile images: path below images/ -> path in the data folder */
    images: Map<string, string>
    issues: BuildIssue[]
    /** files that could not be read or parsed */
    fatal: number
    stats: {
        indexFiles: string[]
        charters: number
        persons: number
        places: number
        orgs: number
        relations: number
        manifests: number
        facsimiles: number
    }
}

/** sha1 as hex (Web Crypto, available in Node and browsers) */
async function sha1(text: string): Promise<string> {
    const hash = await globalThis.crypto.subtle.digest("SHA-1", new TextEncoder().encode(text))
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

/** Decodes UTF-8 (with or without BOM) and UTF-16 (as saved by some Windows editors). */
export function decodeXml(buf: Uint8Array): string {
    if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2))
    if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf.subarray(2))
    const s = new TextDecoder("utf-8").decode(buf)
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

const isUrl = (s: string) => /^[a-z][a-z0-9+.-]*:/i.test(s)

export async function buildData(io: BuildIO): Promise<BuildResult> {
    const show = io.show ?? ((p: string) => p)
    const progress = io.progress ?? (() => {})
    const issues: BuildIssue[] = []
    let fatal = 0

    async function load(file: string): Promise<El | undefined> {
        const fail = (message: string) => {
            issues.push({ level: "error", file: show(file), message })
            fatal++
            return undefined
        }
        let xml: string
        try {
            xml = decodeXml(await io.read(file))
        } catch (e) {
            return fail(`cannot read file: ${(e as Error).message ?? e}`)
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
            const msgs = [...new Set(errors.map((m) => m.split("\n")[0]!.trim()))]
            const hint = msgs.some((m) => /root element/.test(m))
                ? " (file does not start with an XML element: not XML, or wrong encoding?)"
                : ""
            return fail("XML parse error: " + msgs.join("; ") + hint)
        }
        return doc.documentElement as unknown as El
    }

    const xmlBase = (el: El) =>
        el.getAttributeNS("http://www.w3.org/XML/1998/namespace", "base") ?? el.getAttribute("xml:base") ?? undefined
    const xmlFiles = async (dir: string) =>
        (await io.list(dir))
            .filter((e) => !e.dir && e.name.endsWith(".xml"))
            .map((e) => e.name)
            .sort()
            .map((f) => join(dir, f))

    // ---- 1. indices ---------------------------------------------------------------
    // Index files are read from indices/ and from every file a charter links
    // to (xi:include/@href, text/@xml:base), e.g. ../fulda-indices.xml.
    const idx = emptyIndices()
    const indexFiles = new Set<string>()
    const missingIndexFiles = new Map<string, Set<string>>()

    async function loadIndexFile(f: string) {
        if (indexFiles.has(f)) return
        indexFiles.add(f)
        const root = await load(f)
        if (root) readIndices(root, idx, (m) => issues.push({ level: "warning", file: show(f), message: m }))
    }

    async function loadLinkedIndices(tei: El, charterFile: string) {
        const hrefs = [
            ...descendants(tei, "include").map((el) => attr(el, "href")),
            ...descendants(tei, "text").map((el) => xmlBase(el)),
        ].filter((h): h is string => !!h && /\.xml$/i.test(h) && !isUrl(h))
        for (const href of new Set(hrefs)) {
            const f = join(dirname(charterFile), href)
            if (await io.exists(f)) await loadIndexFile(f)
            else {
                if (!missingIndexFiles.has(f)) missingIndexFiles.set(f, new Set())
                missingIndexFiles.get(f)!.add(show(charterFile))
            }
        }
    }

    progress("Reading index files")
    for (const f of await xmlFiles("indices")) await loadIndexFile(f)

    // ---- 2. charters --------------------------------------------------------------
    const charters: Charter[] = []
    const charterFiles = new Map<string, string>() // charter id -> XML file (data path)
    const collections = (await io.list("xml")).filter((e) => e.dir).map((e) => e.name)

    for (const collection of collections) {
        const files = await xmlFiles(join("xml", collection))
        for (const [n, f] of files.entries()) {
            progress(`Reading ${collection}: ${n + 1} of ${files.length}`)
            const tei = await load(f)
            if (!tei) continue
            await loadLinkedIndices(tei, f)
            // charters may also carry their own standOff index blocks
            readIndices(tei, idx, (m) => issues.push({ level: "warning", file: show(f), message: m }))
            const id = `${collection}-${basename(f, ".xml")}`
            charterFiles.set(id, f)
            charters.push(
                parseCharter(tei, {
                    file: show(f),
                    collection,
                    id,
                    issue: (level, message) => issues.push({ level, file: show(f), message }),
                }),
            )
        }
    }
    charters.sort((a, b) => a.id.localeCompare(b.id))

    for (const [f, from] of missingIndexFiles)
        issues.push({
            level: "warning",
            file: show(f),
            message: `index file linked from ${from.size} charter(s) (e.g. ${[...from][0]}) does not exist`,
        })
    if (!indexFiles.size)
        issues.push({
            level: "error",
            file: "-",
            message: `no index file found: put it into ${show("indices")}/ or where the charters link to it (xi:include / xml:base)`,
        })
    else if (!idx.persons.size)
        issues.push({
            level: "error",
            file: "-",
            message: `index files contain no <person> elements: ${[...indexFiles].map(show).join(", ")}`,
        })

    // ---- 2b. Bible references ---------------------------------------------------------
    // <ref type="biblical" cRef="Rom. 3:4">: the verses are stored on the node (bible.ts).
    // The Bible is bible.txt in the data folder, else the one that comes with the site.
    const charterTrees = (c: Charter) => [
        c.body,
        ...Object.values(c.notes),
        c.summary,
        c.physDesc.script,
        ...(c.physDesc.decoration ?? []).map((d) => d.note),
        c.physDesc.additions,
        c.edition.publication,
    ]
    const entityNotes = [...idx.persons.values(), ...idx.places.values()]
    if (charters.some((c) => charterTrees(c).some(hasBibleRefs)) || entityNotes.some((e) => hasBibleRefs(e.note))) {
        let text: string | undefined
        let source = "bible.txt"
        try {
            if (await io.exists("bible.txt")) text = decodeXml(await io.read("bible.txt"))
            else {
                text = await io.bible?.()
                source = "assets/bible.txt"
            }
        } catch (e) {
            issues.push({
                level: "error",
                file: show(source),
                message: `cannot read the Bible: ${(e as Error).message}`,
            })
        }
        const bible = text ? parseBible(text) : undefined
        if (text && !bible?.books.length)
            issues.push({
                level: "error",
                file: show(source),
                message: 'no verses found (expected lines "Book 1:1 text")',
            })
        else if (!text) issues.push({ level: "error", file: "-", message: "Bible references found, but no bible.txt" })
        const lookup = bible?.books.length ? new BibleLookup(bible) : undefined
        for (const c of charters) {
            const issue = (message: string) =>
                issues.push({ level: "warning", file: show(charterFiles.get(c.id) ?? c.id), message })
            const n = charterTrees(c).reduce((sum, t) => sum + markBibleRefs(t, lookup, issue), 0)
            if (n) c.bibleRefs = n
        }
        for (const e of entityNotes)
            markBibleRefs(e.note, lookup, (message) =>
                issues.push({ level: "warning", file: "-", message: `${e.id}: ${message}` }),
            )
    }

    // ---- 2c. references to other charters -------------------------------------------------
    // <ref type="charter" target="012.xml">: the charter is stored on the node (charter-refs.ts),
    // the referring charters on the charter referred to (referencedBy).
    const refs = new CharterRefResolver({
        byId: charterFiles,
        info: new Map(charters.map((c) => [c.id, { id: c.id, title: c.title, date: c.date }])),
    })
    const byId = new Map(charters.map((c) => [c.id, c]))
    for (const c of charters) {
        const file = charterFiles.get(c.id) ?? c.id
        const from = { file, collection: c.collection }
        const issue = (message: string) => issues.push({ level: "warning", file: show(file), message })
        const ids = charterTrees(c).flatMap((t) => refs.mark(t, from, issue))
        if (!ids.length) continue
        c.charterRefs = ids.length
        for (const id of new Set(ids)) {
            const target = byId.get(id)
            if (!target || id === c.id) continue
            ;(target.referencedBy ??= []).push({ id: c.id, title: c.title, date: c.date })
        }
    }
    for (const e of entityNotes)
        refs.mark(e.note, { file: "", collection: "" }, (message) =>
            issues.push({ level: "warning", file: "-", message: `${e.id}: ${message}` }),
        )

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
                if (!cooc.has(k)) cooc.set(k, { source: ps[i]!, target: ps[j]!, charters: [] })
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
    const search: SearchDoc[] = charters.map((c, i) => ({
        id: c.id,
        title: c.title,
        text: c.plainText,
        persons: catalog[i]!.persons.map(personName).join(" "),
        places: catalog[i]!.places.map(placeName).join(" "),
    }))

    /** Compact person-to-person network for the graph view (fetched in the browser, any depth). */
    function personNetwork(): PersonNetwork {
        const isPerson = (id: string) => idx.persons.has(id)
        const relations: PersonNetwork["relations"] = []
        for (const r of idx.relations) {
            const mutual = (r.mutual ?? []).filter(isPerson)
            for (let i = 0; i < mutual.length; i++)
                for (let j = i + 1; j < mutual.length; j++) relations.push([mutual[i]!, mutual[j]!, r.name, 0])
            for (const a of (r.active ?? []).filter(isPerson))
                for (const p of (r.passive ?? []).filter(isPerson)) if (a !== p) relations.push([a, p, r.name, 1])
        }
        return { edges: [...cooc.values()].map((e) => [e.source, e.target, e.charters.length]), relations }
    }

    // ---- 5. IIIF manifests ------------------------------------------------------------
    // facsimile/@sameAs: a manifest URL (fetched, cached for offline builds) or a file
    // path relative to the charter. Pages that name no IIIF service themselves get the
    // one of their canvas (surface/@sameAs, else matched by label).
    type Json = any // manifests are loosely typed; read defensively

    async function loadManifest(ref: string): Promise<{ manifest?: Json; note?: string; error?: string }> {
        if (!isUrl(ref)) {
            if (!(await io.exists(ref))) return { error: `not found` }
            try {
                return { manifest: JSON.parse(new TextDecoder().decode(await io.read(ref))) }
            } catch (e) {
                return { error: `not valid JSON (${(e as Error).message})` }
            }
        }
        const cacheKey = (await sha1(ref)).slice(0, 16) + ".json"
        try {
            const text = await io.fetchText(ref)
            const manifest = JSON.parse(text)
            await io.cache.set(cacheKey, text)
            return { manifest }
        } catch (e) {
            const reason = (e as Error).message ?? String(e)
            const cached = await io.cache.get(cacheKey)
            if (cached === undefined) return { error: `could not be fetched (${reason})` }
            return { manifest: JSON.parse(cached), note: `could not be fetched (${reason}), used the cached copy` }
        }
    }

    const manifests = new Map<string, Promise<Canvas[] | null>>()
    const pagedManifests = new Set<string>()
    const manifestKey = (ref: string, file: string) => (isUrl(ref) ? ref : join(dirname(file), ref))
    const charterManifest = new Map<CharterId, string>() // charter -> manifest key
    function manifestCanvases(ref: string, file: string): Promise<Canvas[] | null> {
        const key = manifestKey(ref, file)
        let loaded = manifests.get(key)
        if (!loaded) {
            progress(`Loading IIIF manifest ${ref}`)
            loaded = loadManifest(key).then(({ manifest, note, error }) => {
                if (note) issues.push({ level: "warning", file: show(file), message: `IIIF manifest ${ref} ${note}` })
                if (error) issues.push({ level: "warning", file: show(file), message: `IIIF manifest ${ref} ${error}` })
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
                    file: show(file),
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
    // can page through the whole book (data/facsimiles/<key>.json)
    const facsimiles = new Map<string, Facsimile>() // file key -> page list
    for (const [key, loaded] of manifests) {
        const list = await loaded
        const users = charters.filter((c) => charterManifest.get(c.id) === key)
        if (!list?.length || !users.length) continue
        const fileKey = (await sha1(key)).slice(0, 12)
        const seen = new Set<string>()
        const pages: FacsimilePage[] = list.map((canvas, i) => {
            const on = users.filter((c) => c.pages.some((p) => p.canvas === canvas.id))
            let label =
                on[0]?.pages.find((p) => p.canvas === canvas.id)?.label || shortLabel(canvas.label) || String(i + 1)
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
    // graphic/@url is a file name ("2v.jpg"). It is looked up in images/<collection>/
    // first (page names repeat across collections), then in images/. page.image becomes
    // the path below images/. Full URLs (http…, IIIF) are left as they are.
    progress("Looking up facsimile images")
    const images = new Map<string, string>() // path below images/ -> data path
    for (const c of charters) {
        for (const p of c.pages) {
            if (!p.image || isUrl(p.image) || p.image.startsWith("/")) continue
            let found: string | undefined
            for (const r of [join(c.collection, p.image), join(p.image)])
                if (await io.exists(join("images", r))) {
                    found = r
                    break
                }
            if (!found) {
                const dir = show("images")
                issues.push({
                    level: "warning",
                    file: show(charterFiles.get(c.id) ?? c.id),
                    message: `image "${p.image}" (page ${p.label}) not found in ${dir}/${c.collection}/ or ${dir}/`,
                })
                continue
            }
            p.image = found
            images.set(found, join("images", found))
        }
    }

    // ---- 7. output ------------------------------------------------------------------
    const files = new Map<string, unknown>()
    for (const c of charters) files.set(`charters/${c.id}.json`, c)
    files.set("catalog.json", catalog)
    files.set("persons.json", [...idx.persons.values()])
    files.set("places.json", [...idx.places.values()])
    files.set("orgs.json", [...idx.orgs.values()])
    files.set("relations.json", { explicit: idx.relations, cooccurrence: [...cooc.values()] })
    files.set("network.json", personNetwork())
    files.set("books.json", [...books.values()])
    files.set("places.geojson", geojson)
    // title, reading text and entity names per charter, for the catalog search (loaded lazily)
    files.set("search.json", search)
    // whole manuscripts (IIIF manifests) for paging through the book, fetched by the viewer
    for (const [key, f] of facsimiles) files.set(`facsimiles/${key}.json`, f)

    return {
        files,
        images,
        issues,
        fatal,
        stats: {
            indexFiles: [...indexFiles].map(show),
            charters: charters.length,
            persons: idx.persons.size,
            places: idx.places.size,
            orgs: idx.orgs.size,
            relations: idx.relations.length,
            manifests: manifests.size,
            facsimiles: facsimiles.size,
        },
    }
}

/** Warnings grouped by kind (quoted values and trailing details left out). */
export function groupWarnings(issues: BuildIssue[]): { kind: string; items: BuildIssue[] }[] {
    const groups = new Map<string, BuildIssue[]>()
    for (const w of issues.filter((i) => i.level === "warning")) {
        const k = w.message.replace(/"[^"]*"/g, '"…"').replace(/\(.*\)$/, "")
        if (!groups.has(k)) groups.set(k, [])
        groups.get(k)!.push(w)
    }
    return [...groups].map(([kind, items]) => ({ kind, items }))
}
