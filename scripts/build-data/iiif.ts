// IIIF Presentation manifests (v2 and v3): read the canvases (pages) with their
// labels and image services, so a TEI <surface> can point at a canvas instead of
// naming an image service itself.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"

export interface Canvas {
    id: string
    label: string
    /** IIIF Image API service URL of the canvas image (without /info.json) */
    service?: string
    /** the image itself (full URL), if there is no service */
    image?: string
    /** small preview image from the manifest (canvas/@thumbnail), if any */
    thumb?: string
    /** never shown as half of a double page (behavior / viewingHint "non-paged" or "facing-pages") */
    single?: boolean
}

const hints = (v: Json): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(String)
const isSingle = (c: Json) =>
    [...hints(c?.behavior), ...hints(c?.viewingHint)].some((h) => h === "non-paged" || h === "facing-pages")

/** the manifest says its pages are double pages (v3 behavior / v2 viewingHint "paged") */
export const isPaged = (manifest: Json): boolean =>
    [
        ...hints(manifest?.behavior),
        ...hints(manifest?.viewingHint),
        ...hints(first(manifest?.sequences)?.viewingHint),
    ].includes("paged")

type Json = any // manifests are loosely typed; read defensively

const str = (v: Json): string | undefined => (typeof v === "string" ? v : undefined)
const idOf = (v: Json): string | undefined => str(v?.id) ?? str(v?.["@id"]) ?? str(v)
const first = <T>(v: T | T[] | undefined): T | undefined => (Array.isArray(v) ? v[0] : v)

// v3: { "en": ["fol. 3r"] }; v2: "fol. 3r", [{ "@value": "fol. 3r" }], ["fol. 3r"]
function labelOf(v: Json): string {
    if (typeof v === "string") return v
    if (Array.isArray(v)) return labelOf(v[0])
    if (v && typeof v === "object") {
        if ("@value" in v) return String(v["@value"])
        const values = Object.values(v)[0]
        return labelOf(values)
    }
    return ""
}

function fromBody(body: Json): Pick<Canvas, "service" | "image"> {
    // a v3 Choice offers alternatives (e.g. colour / infrared): take the first
    if (body?.type === "Choice") body = first(body.items)
    const service = idOf(first(body?.service))
    return { service: service?.replace(/\/info\.json$/, ""), image: idOf(body) }
}

export function canvases(manifest: Json): Canvas[] {
    // v3: items[] are canvases; canvas.items[0].items[0].body is the image
    if (Array.isArray(manifest?.items)) {
        return manifest.items
            .filter((c: Json) => c?.type === "Canvas")
            .map((c: Json) => ({
                id: idOf(c) ?? "",
                label: labelOf(c.label),
                thumb: idOf(first(c.thumbnail)),
                single: isSingle(c) || undefined,
                ...fromBody(first(first(c.items)?.items)?.body),
            }))
    }
    // v2: sequences[0].canvases[]; canvas.images[0].resource is the image
    return (first(manifest?.sequences)?.canvases ?? []).map((c: Json) => ({
        id: idOf(c) ?? "",
        label: labelOf(c.label),
        thumb: idOf(first(c.thumbnail)),
        single: isSingle(c) || undefined,
        ...fromBody(first(c.images)?.resource),
    }))
}

/** "fol. 3r" -> "3r", "[3r]" -> "3r": the label without folio prefix and brackets */
export const shortLabel = (s: string) =>
    s
        .trim()
        .replace(/^(fol(io)?|f)\.?\s*/i, "")
        .replace(/^\[(.*)\]$/, "$1")
        .trim()

/** "fol. 3r", "f. 3 r", "[3r]", "3r" -> "3r" */
export const normLabel = (s: string) =>
    s
        .toLowerCase()
        .replace(/^\s*(fol(io)?|f)\.?\s*/, "")
        .replace(/[\s.[\]()]/g, "")

/**
 * Loads a manifest: a local file, or a URL fetched on every build and cached in
 * `cacheDir`, so builds still work offline (the cached copy is used when the fetch fails).
 */
export async function loadManifest(
    ref: string,
    cacheDir: string,
): Promise<{ manifest?: Json; note?: string; error?: string }> {
    if (!/^https?:/i.test(ref)) {
        if (!existsSync(ref)) return { error: `not found` }
        try {
            return { manifest: JSON.parse(readFileSync(ref, "utf8")) }
        } catch (e) {
            return { error: `not valid JSON (${(e as Error).message})` }
        }
    }
    const cache = join(cacheDir, createHash("sha1").update(ref).digest("hex").slice(0, 16) + ".json")
    try {
        const res = await fetch(ref, { signal: AbortSignal.timeout(20000), headers: { accept: "application/json" } })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const text = await res.text()
        const manifest = JSON.parse(text)
        mkdirSync(cacheDir, { recursive: true })
        writeFileSync(cache, text)
        return { manifest }
    } catch (e) {
        const reason = (e as Error).message
        if (!existsSync(cache)) return { error: `could not be fetched (${reason})` }
        return {
            manifest: JSON.parse(readFileSync(cache, "utf8")),
            note: `could not be fetched (${reason}), used the cached copy`,
        }
    }
}
