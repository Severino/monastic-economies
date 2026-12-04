// IIIF Presentation manifests (v2 and v3): read the canvases (pages) with their
// labels and image services, so a TEI <surface> can point at a canvas instead of
// naming an image service itself.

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
