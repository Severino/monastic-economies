<template>
    <div class="facsimile-viewer">
        <div v-if="page" class="facsimile-stage">
            <div
                v-show="!broken[page.id]"
                ref="container"
                class="osd"
                role="img"
                :aria-label="`Facsimile, fol. ${page.label}`"
            />
            <div v-if="broken[page.id]" class="img-missing">
                <span>fol. {{ page.label }}</span>
                <small>Image {{ page.image || page.iiif }} not available</small>
            </div>
            <div v-if="!broken[page.id]" class="zoom-controls">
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
                <button
                    type="button"
                    title="Fit page"
                    aria-label="Fit page"
                    :disabled="zoom <= 0.01"
                    @click="viewer?.viewport.goHome()"
                >
                    <Maximize />
                </button>
            </div>
        </div>
        <div v-else class="img-missing">
            <small>No facsimile</small>
        </div>

        <nav
            v-if="pages.length > 1"
            class="pager"
            aria-label="Facsimile pages"
            tabindex="0"
            @keydown.left.prevent="go(-1)"
            @keydown.right.prevent="go(1)"
        >
            <button
                v-for="p in pages"
                :key="p.id"
                type="button"
                class="pager-page"
                :class="{ active: p.id === page?.id }"
                :aria-current="p.id === page?.id ? 'page' : undefined"
                tabindex="-1"
                @click="emit('select', p.label)"
            >
                {{ p.label }}
            </button>
        </nav>
    </div>
</template>

<script setup lang="ts">
import { Maximize, ZoomIn, ZoomOut } from "lucide-vue-next"
import type OpenSeadragon from "openseadragon"
import type { PageRef } from "#shared/types"

// Shows one page at a time in OpenSeadragon (loaded client-only): wheel or pinch
// zooms at the pointer, drag pans, the slider and buttons zoom around the centre.
// A page is a IIIF Image API service (tiles, sharp at any zoom) or a plain image;
// IIIF is preferred and the plain image is the fallback when the service fails.
// With several pages a pager at the bottom switches between them (also with ←/→
// while it has focus).
const props = defineProps<{ pages: PageRef[]; current?: string }>()
const emit = defineEmits<{ select: [label: string] }>()

const imageBase = useRuntimeConfig().public.imageBase
const broken = ref<Record<string, boolean>>({})
// graphic/@url is a path below /images/ (set by the build) or a full URL
const src = (image: string) => (/^([a-z][a-z0-9+.-]*:|\/)/i.test(image) ? image : imageBase + image)
const page = computed(() => props.pages.find((p) => p.label === props.current) ?? props.pages[0])
const index = computed(() => (page.value ? props.pages.indexOf(page.value) : -1))

function go(delta: number) {
    const next = props.pages[index.value + delta]
    if (next) emit("select", next.label)
}

// ---- OpenSeadragon ----------------------------------------------------------
// zoom is kept as log2(zoom / fitted zoom): 0 = whole page, 1 = twice as large, …
const ZOOM_STEP = 1.5
const container = ref<HTMLElement>()
const viewer = shallowRef<OpenSeadragon.Viewer>()
const zoom = ref(0)
const maxZoom = ref(4)
const percent = computed(() => Math.round(2 ** zoom.value * 100))

function sources(p: PageRef): (string | object)[] {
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
    else broken.value[p.id] = true
}

function syncZoom() {
    const vp = viewer.value?.viewport
    if (!vp) return
    const home = vp.getHomeZoom()
    maxZoom.value = Math.max(1, Math.log2(vp.getMaxZoom() / home))
    zoom.value = Math.max(0, Math.log2(vp.getZoom() / home))
}

function zoomTo(z: number) {
    const vp = viewer.value?.viewport
    if (!vp) return
    vp.zoomTo(vp.getHomeZoom() * 2 ** Math.min(maxZoom.value, Math.max(0, z)))
}

function zoomBy(factor: number) {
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
        animationTime: 1
    })
    v.addHandler("open", () => {
        if (page.value) broken.value[page.value.id] = false
        syncZoom()
    })
    v.addHandler("open-failed", () => {
        const p = page.value
        if (!p) return
        const next = sources(p)[++attempt]
        if (next) v.open(next as string)
        else broken.value[p.id] = true
    })
    v.addHandler("zoom", syncZoom)
    v.addHandler("resize", syncZoom)
    viewer.value = v
    openPage()
})

watch(page, (p, old) => {
    if (p?.id !== old?.id) openPage()
})

onBeforeUnmount(() => viewer.value?.destroy())
</script>
