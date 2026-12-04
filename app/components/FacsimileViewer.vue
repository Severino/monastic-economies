<template>
    <div ref="root" class="facsimile-viewer" :class="{ fullscreen }">
        <div v-if="page" class="facsimile-stage">
            <div
                v-show="!broken[page.label]"
                ref="container"
                class="osd"
                role="img"
                :aria-label="`Facsimile, fol. ${shownLabel || page.label}`"
            />
            <div v-if="broken[page.label]" class="img-missing">
                <span>fol. {{ page.label }}</span>
                <small>Image {{ page.image || page.iiif || "" }} not available</small>
            </div>
            <div v-if="!broken[page.label]" class="zoom-controls">
                <button
                    type="button"
                    title="Zoom out"
                    aria-label="Zoom out"
                    :disabled="zoom <= 0"
                    @click="zoomBy(1 / ZOOM_STEP)"
                >
                    <ZoomOut />
                </button>
                <input
                    type="range"
                    min="0"
                    :max="maxZoom"
                    step="0.01"
                    :value="zoom"
                    aria-label="Zoom"
                    :aria-valuetext="`${percent} %`"
                    @input="zoomTo(Number(($event.target as HTMLInputElement).value))"
                />
                <button
                    type="button"
                    title="Zoom in"
                    aria-label="Zoom in"
                    :disabled="zoom >= maxZoom"
                    @click="zoomBy(ZOOM_STEP)"
                >
                    <ZoomIn />
                </button>
                <output>{{ percent }} %</output>
                <button type="button" title="Fit page" aria-label="Fit page" :disabled="zoom <= 0.01" @click="fit">
                    <Maximize />
                </button>
                <span class="zoom-sep" aria-hidden="true" />
                <button
                    v-if="sheets.length > 1"
                    type="button"
                    :title="double ? 'Single pages' : 'Double pages'"
                    aria-label="Double pages"
                    :aria-pressed="double"
                    :class="{ on: double }"
                    @click="toggleDouble"
                >
                    <BookOpen v-if="double" />
                    <FileIcon v-else />
                </button>
                <button
                    v-if="canFullscreen"
                    type="button"
                    :title="fullscreen ? 'Exit full screen (Esc)' : 'Full screen'"
                    :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'"
                    @click="toggleFullscreen"
                >
                    <Shrink v-if="fullscreen" />
                    <Expand v-else />
                </button>
            </div>
        </div>
        <div v-else class="img-missing">
            <small>No facsimile</small>
        </div>

        <nav v-if="sheets.length > 1" class="pager" aria-label="Facsimile pages">
            <div
                ref="strip"
                class="pager-strip"
                tabindex="0"
                @keydown.left.prevent="go(-1)"
                @keydown.right.prevent="go(1)"
                @keydown.home.prevent="goTo(0)"
                @keydown.end.prevent="goTo(sheets.length - 1)"
            >
                <button
                    v-for="(s, i) in sheets"
                    :key="s.label"
                    type="button"
                    class="pager-page"
                    :class="{
                        active: shownIdx.includes(i),
                        own: s.own,
                        thumb: !!s.thumb && !thumbBroken[s.thumb],
                        'thumb-missing': !!s.thumb && thumbBroken[s.thumb],
                    }"
                    :aria-current="shownIdx.includes(i) ? 'page' : undefined"
                    :title="sheetTitle(s)"
                    tabindex="-1"
                    @click="goTo(i)"
                >
                    <img
                        v-if="s.thumb && !thumbBroken[s.thumb]"
                        :src="s.thumb"
                        alt=""
                        loading="lazy"
                        decoding="async"
                        @error="thumbBroken[s.thumb] = true"
                    />
                    <span>{{ s.label }}</span>
                </button>
            </div>
            <div v-if="sheets.length > 5" class="pager-controls">
                <button
                    type="button"
                    title="First page"
                    aria-label="First page"
                    :disabled="index <= 0"
                    @click="goTo(0)"
                >
                    <ChevronsLeft />
                </button>
                <button
                    type="button"
                    title="Previous page"
                    aria-label="Previous page"
                    :disabled="shownIdx[0]! <= 0"
                    @click="go(-1)"
                >
                    <ChevronLeft />
                </button>
                <form class="pager-jump" @submit.prevent="jump">
                    <input
                        v-model="jumpTo"
                        type="text"
                        inputmode="text"
                        aria-label="Go to page (folio or number)"
                        title="Folio (e.g. 3r) or page number, then Enter"
                        :class="{ invalid: jumpInvalid }"
                        @focus="($event.target as HTMLInputElement).select()"
                        @blur="resetJump"
                    />
                    <span class="muted">{{ index + 1 }} / {{ sheets.length }}</span>
                </form>
                <button
                    type="button"
                    title="Next page"
                    aria-label="Next page"
                    :disabled="shownIdx.at(-1)! >= sheets.length - 1"
                    @click="go(1)"
                >
                    <ChevronRight />
                </button>
                <button
                    type="button"
                    title="Last page"
                    aria-label="Last page"
                    :disabled="index >= sheets.length - 1"
                    @click="goTo(sheets.length - 1)"
                >
                    <ChevronsRight />
                </button>
            </div>
        </nav>
    </div>
</template>

<script setup lang="ts">
import {
    BookOpen,
    ChevronLeft,
    ChevronRight,
    ChevronsLeft,
    ChevronsRight,
    Expand,
    File as FileIcon,
    Maximize,
    Shrink,
    ZoomIn,
    ZoomOut,
} from "lucide-vue-next"
import type OpenSeadragon from "openseadragon"
import type { Facsimile, FacsimileCharter, PageRef } from "#shared/types"

// Shows one page at a time in OpenSeadragon (loaded client-only): wheel or pinch
// zooms at the pointer, drag pans, the slider and buttons zoom around the centre.
// A page is a IIIF Image API service (tiles, sharp at any zoom) or a plain image;
// IIIF is preferred and the plain image is the fallback when the service fails.
//
// Pages: the charter's own pages, or, when they come from a IIIF manifest, every page
// of the manuscript (public/data/facsimiles/<key>.json, fetched in the browser), so one
// can leaf through the whole book; the charter's own pages are marked in the pager.
// The pager shows a strip of page previews (←/→, Home/End while focused) and, for
// longer books, first / previous / page input / next / last.
const props = defineProps<{ pages: PageRef[]; current?: string; facsimile?: string }>()
const emit = defineEmits<{
    select: [label: string]
    /** charters on the shown page (null while the manuscript is not loaded or there is none) */
    sheet: [charters: FacsimileCharter[] | null]
}>()

interface Sheet {
    label: string
    iiif?: string
    image?: string
    thumb?: string
    /** one of this charter's pages */
    own: boolean
    charters?: FacsimileCharter[]
    /** never half of a double page */
    single?: boolean
}

const imageBase = isDesktop ? desktopImageBase() : useRuntimeConfig().public.imageBase
const broken = ref<Record<string, boolean>>({})
// graphic/@url is a path below /images/ (set by the build) or a full URL
const src = (image: string) => (/^([a-z][a-z0-9+.-]*:|\/)/i.test(image) ? image : imageBase + image)
const iiifThumb = (info: string) => info.replace(/\/info\.json$/, "/full/,160/0/default.jpg")

const manuscript = shallowRef<Facsimile | null>(null)
const ownSheets = computed<Sheet[]>(() =>
    props.pages.map((p) => ({
        label: p.label,
        iiif: p.iiif,
        image: p.image || undefined,
        thumb: p.image ? src(p.image) : p.iiif ? iiifThumb(p.iiif) : undefined,
        own: true,
    })),
)
const sheets = computed<Sheet[]>(() => {
    const book = manuscript.value?.pages
    if (!book?.length) return ownSheets.value
    const own = new Map(ownSheets.value.map((s) => [s.label, s]))
    return book.map((p) => {
        const mine = own.get(p.label)
        return {
            label: p.label,
            iiif: mine?.iiif ?? p.iiif,
            // a local image of the charter page is the fallback for the manuscript's image
            image: mine?.image ?? p.image,
            thumb: p.thumb ?? mine?.thumb,
            own: !!mine,
            charters: p.charters,
            single: p.single,
        }
    })
})
const index = computed(() => {
    const i = sheets.value.findIndex((s) => s.label === props.current)
    return i >= 0 ? i : props.current ? -1 : 0
})
// a charter page that is missing from the manuscript is still shown (not in the pager)
const page = computed<Sheet | undefined>(
    () => sheets.value[index.value] ?? ownSheets.value.find((s) => s.label === props.current) ?? sheets.value[0],
)

// ---- double pages ---------------------------------------------------------------
// Pairs: a verso and the next recto ("2v" + "3r") when the labels are folios; otherwise,
// as IIIF "paged" books are laid out, the first page alone and then pairs. Pages marked
// non-paged / facing-pages in the manifest always stand alone.
const DOUBLE_KEY = "monastic-economies:facsimile-double"
const double = ref(false)
const folio = (label: string) => {
    const m = /^(\d+)([rv])$/i.exec(label)
    return m ? Number(m[1]) * 2 + (m[2]!.toLowerCase() === "v" ? 1 : 0) : null
}
const spreads = computed<number[][]>(() => {
    const list = sheets.value
    const byFolio = list.some((s) => folio(s.label) !== null)
    const out: number[][] = []
    let paged = 0 // pages laid out so far without folio labels
    for (let i = 0; i < list.length; i++) {
        const a = list[i]!
        const b = list[i + 1]
        let pair = false
        if (b && !a.single && !b.single) {
            if (byFolio) {
                const fa = folio(a.label)
                const fb = folio(b.label)
                pair = fa !== null && fb === fa + 1 && fa % 2 === 1
            } else pair = paged % 2 === 1
        }
        if (!a.single) paged += pair ? 2 : 1
        out.push(pair ? [i, ++i] : [i])
    }
    return out
})
const spreadOf = computed(() => spreads.value.findIndex((sp) => sp.includes(index.value)))
/** indexes of the pages shown now */
const shownIdx = computed(() => (double.value && spreadOf.value >= 0 ? spreads.value[spreadOf.value]! : [index.value]))
const shown = computed<Sheet[]>(() =>
    double.value && spreadOf.value >= 0 ? shownIdx.value.map((i) => sheets.value[i]!) : page.value ? [page.value] : [],
)
const shownLabel = computed(() => shown.value.map((s) => s.label).join("–"))
function toggleDouble() {
    double.value = !double.value
    try {
        localStorage.setItem(DOUBLE_KEY, double.value ? "1" : "0")
    } catch {
        /* storage unavailable */
    }
}

// ---- full screen (the whole viewer with its pager) ---------------------------------
const root = ref<HTMLElement>()
const canFullscreen = ref(false)
const fullscreen = ref(false)
const onFullscreenChange = () => (fullscreen.value = document.fullscreenElement === root.value)
function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else root.value?.requestFullscreen().catch(() => {})
}

const sheetTitle = (s: Sheet) =>
    `fol. ${s.label}` +
    (s.charters?.length ? ` · ${s.charters.map((c) => `${c.collection} no. ${c.number}`).join(", ")}` : "")

function goTo(i: number) {
    const next = sheets.value[Math.max(0, Math.min(sheets.value.length - 1, i))]
    if (next && next.label !== page.value?.label) emit("select", next.label)
}
function go(delta: number) {
    if (!double.value || spreadOf.value < 0) return goTo(index.value + delta)
    const next = spreads.value[spreadOf.value + delta]
    if (next) goTo(next[0]!)
}

// page input: a folio label ("3r", "fol. 3r") or a page number (1 = first page)
const jumpTo = ref("")
const jumpInvalid = ref(false)
const resetJump = () => {
    jumpTo.value = page.value?.label ?? ""
    jumpInvalid.value = false
}
watch(page, resetJump, { immediate: true })
function jump(e: Event) {
    const q = jumpTo.value
        .trim()
        .replace(/^(fol(io)?|f)\.?\s*/i, "")
        .toLowerCase()
    let i = sheets.value.findIndex((s) => s.label.toLowerCase() === q)
    if (i < 0 && /^\d+$/.test(q)) i = Number(q) - 1
    if (i < 0 || i >= sheets.value.length) {
        jumpInvalid.value = true
        return
    }
    jumpInvalid.value = false
    goTo(i)
    ;((e.target as HTMLFormElement).querySelector("input") as HTMLInputElement | null)?.blur()
}

// keep the current page tile in view (without scrolling the page itself)
const strip = ref<HTMLElement>()

// previews that could not be loaded show the striped "not available" pattern instead of a broken image;
// an image that failed before hydration never fires @error, so look at the loaded ones as well
const thumbBroken = ref<Record<string, boolean>>({})
function checkThumbs() {
    for (const img of strip.value?.querySelectorAll("img") ?? []) {
        if (img.complete && img.naturalWidth === 0) thumbBroken.value[img.getAttribute("src")!] = true
    }
}
function centreTile(smooth = true) {
    const el = strip.value?.children[index.value] as HTMLElement | undefined
    if (!strip.value || !el) return
    strip.value.scrollTo({
        left: el.offsetLeft - strip.value.clientWidth / 2 + el.offsetWidth / 2,
        behavior: smooth ? "smooth" : "auto",
    })
}
watch(index, () => nextTick(() => centreTile()))

watch(
    () => (manuscript.value ? (page.value?.charters ?? []) : null),
    (charters) => emit("sheet", charters),
    { immediate: true },
)

// ---- OpenSeadragon ----------------------------------------------------------
// zoom is kept as log2(zoom / fitted zoom): 0 = whole page, 1 = twice as large, …
const ZOOM_STEP = 1.5
const container = ref<HTMLElement>()
const viewer = shallowRef<OpenSeadragon.Viewer>()
const zoom = ref(0)
const maxZoom = ref(4)
const percent = computed(() => Math.round(2 ** zoom.value * 100))

function sources(p: Sheet): (string | object)[] {
    const list: (string | object)[] = []
    if (p.iiif) list.push(p.iiif)
    if (p.image) list.push({ type: "image", url: src(p.image) })
    return list
}

// open the page's first source; on failure try the next one, then mark it broken
let attempt = 0
function openPage() {
    const v = viewer.value
    const p = page.value
    if (!v || !p) return
    attempt = 0
    if (shown.value.length > 1) {
        // double page: side by side, a small gap between them; each page with its first source
        // (a page that fails is replaced by its fallback, see add-item-failed)
        v.open(
            shown.value.map((s, k) => ({
                tileSource: sources(s)[0] as string,
                x: k * 1.02,
                y: 0,
                width: 1,
            })),
        )
        return
    }
    const list = sources(p)
    if (list.length) v.open(list[0] as string)
    else broken.value[p.label] = true
}

function syncZoom() {
    const vp = viewer.value?.viewport
    if (!vp) return
    const home = vp.getHomeZoom()
    maxZoom.value = Math.max(1, Math.log2(vp.getMaxZoom() / home))
    zoom.value = Math.max(0, Math.log2(vp.getZoom() / home))
}

// the page is shown whole (not zoomed by the user): keep it whole when the pane resizes
let fitted = true
function fit() {
    fitted = true
    viewer.value?.viewport.goHome()
}

function zoomTo(z: number) {
    fitted = false
    const vp = viewer.value?.viewport
    if (!vp) return
    vp.zoomTo(vp.getHomeZoom() * 2 ** Math.min(maxZoom.value, Math.max(0, z)))
}

function zoomBy(factor: number) {
    fitted = false
    viewer.value?.viewport.zoomBy(factor)
    viewer.value?.viewport.applyConstraints()
}

onMounted(async () => {
    if (!container.value) return
    const { default: OSD } = await import("openseadragon")
    if (!container.value) return
    const v = OSD({
        element: container.value,
        // own Lucide controls instead of OpenSeadragon's image buttons
        showNavigationControl: false,
        // canvas drawer: WebGL would need CORS headers on every external image
        drawer: "canvas",
        visibilityRatio: 0.5,
        minZoomImageRatio: 1,
        maxZoomPixelRatio: 4,
        gestureSettingsMouse: { clickToZoom: false },
        // on phones one finger scrolls the page, two fingers pan and zoom
        cooperativeGestures: matchMedia("(pointer: coarse)").matches,
        springStiffness: 20,
        animationTime: 1,
    })
    v.addHandler("open", () => {
        fitted = true
        if (page.value) broken.value[page.value.label] = false
        syncZoom()
    })
    v.addHandler("add-item-failed", (e) => {
        // one page of a double page: try its fallback in the same place
        const k = shown.value.findIndex((s) => sources(s)[0] === e.source)
        const fallback = k >= 0 ? sources(shown.value[k]!)[1] : undefined
        if (fallback && shown.value.length > 1)
            v.addTiledImage({ tileSource: fallback as string, x: k * 1.02, y: 0, width: 1 })
    })
    v.addHandler("open-failed", () => {
        const p = page.value
        if (!p) return
        if (shown.value.length > 1) {
            // both pages failed: show the current page alone, with its fallbacks
            attempt = 0
            const list = sources(p)
            if (list.length) return v.open(list[0] as string)
        }
        const next = sources(p)[++attempt]
        if (next) v.open(next as string)
        else broken.value[p.label] = true
    })
    v.addHandler("zoom", syncZoom)
    // OpenSeadragon keeps the zoom level when the pane changes size (e.g. the pager grows
    // once the manuscript's pages are loaded); a page shown whole should stay whole
    // (after the frame: OpenSeadragon pans and zooms itself right after this event)
    v.addHandler("after-resize", () =>
        requestAnimationFrame(() => {
            if (fitted) v.viewport.goHome(true)
            syncZoom()
        }),
    )
    for (const e of ["canvas-scroll", "canvas-pinch", "canvas-double-click"] as const)
        v.addHandler(e, () => (fitted = false))
    viewer.value = v
    canFullscreen.value = !!document.fullscreenEnabled
    document.addEventListener("fullscreenchange", onFullscreenChange)
    let stored: string | null = null
    try {
        stored = localStorage.getItem(DOUBLE_KEY)
    } catch {
        /* storage unavailable */
    }
    double.value = stored === "1"
    openPage()
    nextTick(() => {
        centreTile(false)
        checkThumbs()
    })
    if (props.facsimile) {
        try {
            manuscript.value = await $fetch<Facsimile>(dataUrl(`facsimiles/${props.facsimile}.json`))
            // a book the manifest calls "paged" opens as double pages unless the viewer chose otherwise
            if (stored === null && manuscript.value.paged) double.value = true
            nextTick(() => centreTile(false))
        } catch {
            // the charter's own pages are still there
        }
    }
})

watch(
    () => shown.value.map((s) => s.label + JSON.stringify(sources(s))).join("|"),
    (now, before) => {
        if (now !== before) openPage()
    },
)

onBeforeUnmount(() => {
    document.removeEventListener("fullscreenchange", onFullscreenChange)
    viewer.value?.destroy()
})
</script>

<style scoped>
.facsimile-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
}

/* OpenSeadragon viewer with zoom controls (top right) */
.facsimile-stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    padding: var(--space-4);
}

.facsimile-stage .img-missing {
    flex: 1;
}

.facsimile-stage .osd {
    flex: 1;
    min-width: 0;
}

.zoom-controls {
    position: absolute;
    top: var(--space-6);
    right: var(--space-6);
    z-index: 3;
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1);
    font: 0.75rem var(--font-ui);
    color: var(--muted);
    background: var(--surface);
    border: var(--border-line);
    border-radius: var(--radius-pill);
    box-shadow: var(--shadow-sm);
}

.zoom-controls button,
.pager-controls button {
    display: grid;
    place-items: center;
    width: 1.9rem;
    height: 1.9rem;
    padding: 0;
    color: var(--muted);
    background: none;
    border: none;
    border-radius: 50%;
    cursor: pointer;
}

.zoom-controls button:hover:not(:disabled),
.pager-controls button:hover:not(:disabled) {
    color: var(--text);
    background: var(--bg);
}

.zoom-controls button:disabled,
.pager-controls button:disabled {
    opacity: 0.4;
    cursor: default;
}

.zoom-controls .lucide,
.pager-controls .lucide {
    width: 1.1rem;
    height: 1.1rem;
}

.zoom-controls input {
    width: 7rem;
    accent-color: var(--accent);
}

.zoom-controls output {
    min-width: 3rem;
    text-align: right;
    font-variant-numeric: tabular-nums;
}

@media (max-width: 600px) {
    .zoom-controls input {
        width: 4.5rem;
    }
}

.img-missing {
    display: grid;
    place-content: center;
    text-align: center;
    gap: 0.3rem;
    background: repeating-linear-gradient(45deg, var(--surface), var(--surface) 10px, var(--bg) 10px, var(--bg) 20px);
    border: var(--border-dashed);
    color: var(--muted);
}

.img-missing span {
    font-family: var(--font-text);
    font-size: 1.4rem;
    color: var(--text);
}

.pager {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: 0.6rem var(--space-4) 0.8rem;
    border-top: var(--border-line);
    background: var(--surface);
}

/* page previews, scrolled so the current page stays in view */
.pager-strip {
    display: flex;
    justify-content: safe center;
    gap: 0.4rem;
    overflow-x: auto;
    padding: 2px;
    scrollbar-width: thin;
}

.pager-strip:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: var(--radius-sm);
}

.pager-page {
    position: relative;
    flex: none;
    width: 2.6rem;
    height: 3.5rem;
    display: grid;
    place-items: end center;
    padding: 0 0 0.2rem;
    overflow: hidden;
    font: 0.72rem var(--font-ui);
    color: var(--muted);
    background: var(--bg);
    border: var(--border-line);
    border-radius: var(--radius-sm);
    cursor: pointer;
}

.pager-page img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
}

.pager-page span {
    position: relative;
    padding: 0 var(--space-1);
    line-height: 1.35;
}

.pager-page.thumb span {
    background: var(--surface);
    border-radius: var(--radius-xs);
}

/* preview that could not be loaded: same stripes as a missing facsimile */
.pager-page.thumb-missing {
    background: repeating-linear-gradient(45deg, var(--surface), var(--surface) 4px, var(--bg) 4px, var(--bg) 8px);
    border-style: dashed;
}

.pager-page.thumb-missing span {
    background: var(--surface);
    border-radius: var(--radius-xs);
}

/* pages of this charter (when the whole manuscript is shown) */
.pager-page.own::before {
    content: "";
    position: absolute;
    z-index: 1;
    top: 3px;
    right: 3px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
    box-shadow: 0 0 0 1.5px var(--surface);
}

.pager-page:hover {
    border-color: var(--muted);
}

.pager-page.active {
    border-color: var(--accent);
    color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
    font-weight: var(--font-weight-bold);
}

/* first / previous / page input / next / last */
.pager-controls {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: var(--space-1);
    font: 0.75rem var(--font-ui);
    color: var(--muted);
}

.pager-jump {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0 var(--space-1);
}

.pager-jump input {
    width: 4.5rem;
    padding: 0.2rem var(--space-2);
    font: inherit;
    text-align: center;
    color: var(--text);
    background: var(--bg);
    border: var(--border-line);
    border-radius: var(--radius-pill);
}

.pager-jump input:focus {
    outline: none;
    border-color: var(--accent);
}

.pager-jump input.invalid {
    border-color: var(--red);
}

.pager-jump .muted {
    min-width: 3.5rem;
    font-variant-numeric: tabular-nums;
}

/* facsimile viewer: double pages and full screen toggles next to the zoom controls */
.zoom-sep {
    width: 1px;
    height: 1.2rem;
    margin: 0 0.15rem;
    background: var(--border);
}

.zoom-controls button.on {
    color: var(--accent);
}

.facsimile-viewer.fullscreen {
    background: var(--bg);
}
</style>
