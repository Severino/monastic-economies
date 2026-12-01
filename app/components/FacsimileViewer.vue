<template>
    <div class="facsimile-viewer">
        <div v-if="page" class="facsimile-stage">
            <div
                v-show="!broken[page.label]"
                ref="container"
                class="osd"
                role="img"
                :aria-label="`Facsimile, fol. ${page.label}`"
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
                    :class="{ active: i === index, own: s.own, thumb: !!s.thumb }"
                    :aria-current="i === index ? 'page' : undefined"
                    :title="sheetTitle(s)"
                    tabindex="-1"
                    @click="goTo(i)"
                >
                    <img v-if="s.thumb" :src="s.thumb" alt="" loading="lazy" decoding="async" />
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
                    :disabled="index <= 0"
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
                    :disabled="index >= sheets.length - 1"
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
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Maximize, ZoomIn, ZoomOut } from "lucide-vue-next"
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
}

const imageBase = useRuntimeConfig().public.imageBase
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

const sheetTitle = (s: Sheet) =>
    `fol. ${s.label}` +
    (s.charters?.length ? ` · ${s.charters.map((c) => `${c.collection} no. ${c.number}`).join(", ")}` : "")

function goTo(i: number) {
    const next = sheets.value[Math.max(0, Math.min(sheets.value.length - 1, i))]
    if (next && next.label !== page.value?.label) emit("select", next.label)
}
const go = (delta: number) => goTo(index.value + delta)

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
    v.addHandler("open-failed", () => {
        const p = page.value
        if (!p) return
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
    openPage()
    nextTick(() => centreTile(false))
    if (props.facsimile) {
        try {
            manuscript.value = await $fetch<Facsimile>(`/data/facsimiles/${props.facsimile}.json`)
            nextTick(() => centreTile(false))
        } catch {
            // the charter's own pages are still there
        }
    }
})

watch(
    () => page.value && page.value.label + JSON.stringify(sources(page.value)),
    (now, before) => {
        if (now !== before) openPage()
    },
)

onBeforeUnmount(() => viewer.value?.destroy())
</script>
