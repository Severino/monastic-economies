<template>
    <span
        ref="anchor"
        class="tei-bible"
        role="button"
        tabindex="0"
        aria-haspopup="dialog"
        :aria-expanded="open"
        :title="passage.ref"
        @click.stop="toggle"
        @keydown.enter.prevent="toggle"
        @keydown.space.prevent="toggle"
    >
        <slot />
    </span>
    <Teleport v-if="open" to="body">
        <div
            ref="popup"
            class="bible-popup"
            :class="{ below }"
            role="dialog"
            :aria-label="passage.ref"
            :style="{ left: `${pos.x}px`, top: `${pos.y}px` }"
            @click.stop
        >
            <div class="bible-head">
                <BookOpen :size="15" aria-hidden="true" />
                <strong>{{ passage.ref }}</strong>
                <span v-if="passage.version" class="muted">
                    {{ passage.version }}
                </span>
                <button type="button" class="bible-close" aria-label="Close" @click="close">
                    <X :size="15" />
                </button>
            </div>
            <div class="bible-text">
                <template v-for="(v, i) in passage.verses" :key="`${v.book} ${v.n}`">
                    <div v-if="many && v.book !== passage.verses[i - 1]?.book" class="bible-book">
                        {{ v.book }}
                    </div>
                    <p>
                        <sup class="bible-n">{{ v.n }}</sup>
                        {{ v.text }}
                    </p>
                </template>
            </div>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
// A Bible reference in TEI text (<ref type="biblical" cRef>): coloured; a click (or Enter)
// opens the verses, looked up by the build, in a popup over the reference.
import { BookOpen, X } from "lucide-vue-next"
import type { BiblePassage } from "#shared/types"

const props = defineProps<{ passage: BiblePassage }>()

const anchor = ref<HTMLElement>()
const popup = ref<HTMLElement>()
const open = ref(false)
const below = ref(false)
const pos = reactive({ x: 0, y: 0 })
const many = computed(() => new Set(props.passage.verses.map((v) => v.book)).size > 1)

/** above the reference, or below it when there is no room; kept inside the window */
function place() {
    const a = anchor.value?.getBoundingClientRect()
    const p = popup.value
    if (!a || !p) return
    const margin = 8
    const w = p.offsetWidth
    const h = p.offsetHeight
    pos.x = Math.min(Math.max(margin, a.left + a.width / 2 - w / 2), window.innerWidth - w - margin)
    below.value = a.top - h - margin < 0 && a.bottom + h + margin <= window.innerHeight
    pos.y = below.value ? a.bottom + 6 : Math.max(margin, a.top - h - 6)
}

function onOutside(e: PointerEvent) {
    const t = e.target as Node
    if (!popup.value?.contains(t) && !anchor.value?.contains(t)) close()
}

function onKey(e: KeyboardEvent) {
    if (e.key === "Escape") {
        close()
        anchor.value?.focus()
    }
}

function listen(on: boolean) {
    const m = on ? "addEventListener" : "removeEventListener"
    document[m]("pointerdown", onOutside as EventListener, true)
    document[m]("keydown", onKey as EventListener)
    // the transcript scrolls in its own pane: follow the reference
    window[m]("scroll", place, true)
    window[m]("resize", place)
}

async function toggle() {
    if (open.value) return close()
    open.value = true
    listen(true)
    await nextTick()
    place()
}

function close() {
    open.value = false
    listen(false)
}

onBeforeUnmount(() => listen(false))
</script>

<style scoped>
.tei-bible {
    color: var(--bible);
    cursor: pointer;
    border-radius: var(--radius-xs);
}

.tei-bible:hover,
.tei-bible[aria-expanded="true"] {
    background: color-mix(in srgb, var(--bible) 12%, transparent);
}

.tei-bible:focus-visible {
    outline: 2px solid var(--bible);
    outline-offset: 1px;
}

.bible-popup {
    position: fixed;
    z-index: 100;
    width: min(26rem, calc(100vw - 1rem));
    max-height: min(22rem, 60vh);
    display: flex;
    flex-direction: column;
    border: var(--border-line);
    border-top: 3px solid var(--bible);
    border-radius: var(--radius-lg);
    background: var(--surface);
    box-shadow: var(--shadow-lg);
    color: var(--text);
    white-space: normal;
    text-align: left;
}

.bible-head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
    border-bottom: var(--border-line);
    font: 0.85rem var(--font-ui);
    color: var(--bible);
}

.bible-head strong {
    font-weight: 600;
    color: var(--text);
}

.bible-head .muted {
    font-size: 0.75rem;
}

.bible-close {
    display: grid;
    place-items: center;
    margin-left: auto;
    padding: var(--space-1);
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted);
    cursor: pointer;
}

.bible-close:hover {
    background: var(--action-bg);
    color: var(--text);
}

.bible-text {
    overflow-y: auto;
    padding: var(--space-2) var(--space-3) var(--space-3);
    font-family: var(--font-text);
    font-size: 0.98rem;
    line-height: 1.55;
}

.bible-text p {
    margin: 0 0 var(--space-1);
}

.bible-book {
    margin: var(--space-2) 0 var(--space-1);
    font: 600 0.75rem var(--font-ui);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
}

.bible-book:first-child {
    margin-top: 0;
}

.bible-n {
    margin-right: 0.2em;
    font: 0.68rem var(--font-ui);
    color: var(--bible);
}
</style>
