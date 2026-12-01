<script setup lang="ts">
import { Search } from "lucide-vue-next"
import type { PageRef } from "#shared/types"

// Shows one page at a time, filling the pane. With several pages a pager at
// the bottom switches between them (also with ←/→ while it has focus).
// The magnifier button turns on a lens that follows the pointer and shows the
// image enlarged underneath it; the wheel or the slider sets the magnification.
const props = defineProps<{ pages: PageRef[]; current?: string }>()
const emit = defineEmits<{ select: [label: string] }>()

const imageBase = useRuntimeConfig().public.imageBase
const broken = ref<Record<string, boolean>>({})
const page = computed(() => props.pages.find((p) => p.label === props.current) ?? props.pages[0])
const index = computed(() => (page.value ? props.pages.indexOf(page.value) : -1))
const src = computed(() => (page.value ? imageBase + page.value.image : ""))

function go(delta: number) {
    const next = props.pages[index.value + delta]
    if (next) emit("select", next.label)
}

// an image that failed before hydration never fires @error on the client
const img = ref<HTMLImageElement>()
function checkImage() {
    const el = img.value
    if (el && page.value && el.complete && el.naturalWidth === 0) broken.value[page.value.id] = true
}
onMounted(checkImage)
watch(page, () => {
    lens.value = null
    nextTick(checkImage)
})

// ---- magnifier ------------------------------------------------------------
const ZOOM_MIN = 1.5
const ZOOM_MAX = 8
const ZOOM_KEY = "monastic-economies:magnifier-zoom"
const magnifier = ref(false)
const zoom = ref(3)
const stage = ref<HTMLElement>()
// lens state while the pointer is over the image (null: hidden)
const lens = ref<{
    x: number
    y: number
    size: number
    bgW: number
    bgH: number
    bgX: number
    bgY: number
} | null>(null)
let lastPointer: { x: number; y: number; touch: boolean } | null = null

onMounted(() => {
    try {
        const saved = Number(localStorage.getItem(ZOOM_KEY))
        if (saved >= ZOOM_MIN && saved <= ZOOM_MAX) zoom.value = saved
    } catch {}
})
watch(zoom, (z) => {
    try {
        localStorage.setItem(ZOOM_KEY, String(z))
    } catch {}
    if (lastPointer) updateLens(lastPointer.x, lastPointer.y, lastPointer.touch)
})

function setZoom(z: number) {
    zoom.value = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 10) / 10
}

function toggleMagnifier() {
    magnifier.value = !magnifier.value
    if (!magnifier.value) hideLens()
}

function hideLens() {
    lens.value = null
    lastPointer = null
}

// the image is drawn with object-fit: contain, so its painted area is smaller
// than the element; position the lens against the painted area
function updateLens(x: number, y: number, touch: boolean) {
    const el = img.value
    const box = stage.value?.getBoundingClientRect()
    if (!el || !box || !el.naturalWidth) return
    lastPointer = { x, y, touch }
    const r = el.getBoundingClientRect()
    const scale = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight)
    const w = el.naturalWidth * scale
    const h = el.naturalHeight * scale
    const px = x - (r.left + (r.width - w) / 2)
    const py = y - (r.top + (r.height - h) / 2)
    if (px < 0 || py < 0 || px > w || py > h) {
        lens.value = null
        return
    }
    const size = Math.round(Math.min(260, box.width * 0.5, box.height * 0.5))
    const z = zoom.value
    // on touch the lens sits above the finger, so the finger does not cover it
    const lift = touch ? size * 0.75 : 0
    lens.value = {
        x: x - box.left - size / 2,
        y: y - box.top - size / 2 - lift,
        size,
        bgW: w * z,
        bgH: h * z,
        bgX: size / 2 - px * z,
        bgY: size / 2 - py * z,
    }
}

function onPointer(e: PointerEvent) {
    if (!magnifier.value) return
    updateLens(e.clientX, e.clientY, e.pointerType === "touch")
}

function onWheel(e: WheelEvent) {
    if (!magnifier.value || !lens.value) return
    e.preventDefault()
    // trackpads send many small deltas, mouse wheels a few large ones
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
    setZoom(zoom.value * Math.exp(-delta * 0.002))
}

const lensStyle = computed(() => {
    const l = lens.value
    if (!l) return {}
    return {
        width: `${l.size}px`,
        height: `${l.size}px`,
        transform: `translate(${l.x}px, ${l.y}px)`,
        backgroundImage: `url("${src.value}")`,
        backgroundSize: `${l.bgW}px ${l.bgH}px`,
        backgroundPosition: `${l.bgX}px ${l.bgY}px`,
    }
})
</script>

<template>
    <div class="facsimile-viewer">
        <div
            v-if="page"
            ref="stage"
            class="facsimile-stage"
            :class="{ magnifying: magnifier }"
            @keydown.esc="magnifier && toggleMagnifier()"
        >
            <img
                v-show="!broken[page.id]"
                ref="img"
                :key="page.id"
                :src="src"
                :alt="`Facsimile, fol. ${page.label}`"
                @error="broken[page.id] = true"
                @pointerdown="onPointer"
                @pointermove="onPointer"
                @pointerleave="hideLens"
                @pointercancel="hideLens"
                @wheel="onWheel"
            />
            <div v-if="broken[page.id]" class="img-missing">
                <span>fol. {{ page.label }}</span>
                <small>Image {{ page.image }} not available</small>
            </div>
            <div v-if="lens" class="magnifier-lens" :style="lensStyle" aria-hidden="true" />
            <div v-if="!broken[page.id]" class="magnifier-controls">
                <button
                    type="button"
                    class="magnifier-toggle"
                    :class="{ active: magnifier }"
                    :aria-pressed="magnifier"
                    :title="magnifier ? 'Turn magnifier off (Esc)' : 'Magnifier'"
                    aria-label="Magnifier"
                    @click="toggleMagnifier"
                >
                    <Search />
                </button>
                <label v-if="magnifier" class="magnifier-zoom">
                    <input
                        type="range"
                        :min="ZOOM_MIN"
                        :max="ZOOM_MAX"
                        step="0.1"
                        :value="zoom"
                        aria-label="Magnification"
                        @input="setZoom(Number(($event.target as HTMLInputElement).value))"
                    />
                    <output>{{ zoom.toFixed(1) }}×</output>
                </label>
            </div>
        </div>
        <div v-else class="img-missing"><small>No facsimile</small></div>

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
