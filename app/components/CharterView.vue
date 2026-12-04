<template>
    <div v-if="error" class="notice">Charter “{{ id }}” not found.</div>
    <article v-else-if="charter" class="split charter-view">
        <section class="pane facsimile" aria-label="Facsimile">
            <FacsimileViewer
                :pages="charter.pages"
                :current="currentPage"
                :facsimile="charter.facsimile"
                @select="selectPage"
                @sheet="sheetCharters = $event"
            />
            <Transition name="slide">
                <aside v-if="panel === 'glossary'" id="glossary" class="side-panel entities" aria-label="Glossary">
                    <div class="side-panel-head">
                        <h2>Glossary</h2>
                        <button type="button" class="icon-btn" aria-label="Close glossary" @click="panel = null">
                            <X :size="18" aria-hidden="true" />
                        </button>
                    </div>
                    <div v-if="entities.persons.length">
                        <h3>Persons</h3>
                        <ul>
                            <li v-for="p in entities.persons" :key="p.id">
                                <NuxtLink :to="`/persons/${p.id}`">{{ persons?.[p.id]?.name ?? p.id }}</NuxtLink>
                                <span v-if="p.roles.length" class="muted"> · {{ p.roles.map(label).join(", ") }}</span>
                            </li>
                        </ul>
                    </div>
                    <div v-if="entities.places.length">
                        <h3>Places</h3>
                        <ul>
                            <li v-for="p in entities.places" :key="p.id">
                                <NuxtLink :to="`/places/${p.id}`">{{ placeName(places?.[p.id]) }}</NuxtLink>
                                <span v-if="p.roles.length" class="muted"> · {{ p.roles.map(label).join(", ") }}</span>
                            </li>
                        </ul>
                    </div>
                    <div v-if="entities.orgs.length">
                        <h3>Organisations</h3>
                        <ul>
                            <li v-for="o in entities.orgs" :key="o.id">
                                {{ orgName(orgs?.[o.id]) }}
                                <span v-if="o.roles.length" class="muted"> · {{ o.roles.map(label).join(", ") }}</span>
                            </li>
                        </ul>
                    </div>
                </aside>
            </Transition>
            <Transition name="slide">
                <aside v-if="panel === 'source'" id="source" class="side-panel" aria-label="Source description">
                    <div class="side-panel-head">
                        <h2>Source description</h2>
                        <button
                            type="button"
                            class="icon-btn"
                            aria-label="Close source description"
                            @click="panel = null"
                        >
                            <X :size="18" aria-hidden="true" />
                        </button>
                    </div>
                    <SourceDescription :charter="charter" />
                </aside>
            </Transition>
        </section>

        <section ref="transcript" class="pane transcript">
            <header ref="head" class="charter-head">
                <div class="head-row">
                    <p class="eyebrow">
                        {{ charter.collection }} · no. {{ charter.number
                        }}<template v-if="charter.altNumber"> ({{ charter.altNumber }})</template>
                    </p>
                    <ul class="meta-items">
                        <li v-if="charter.manuscript.idno" :title="manuscriptTitle">
                            <Library :size="15" aria-hidden="true" />
                            <span class="sr-only">Manuscript</span>{{ charter.manuscript.idno }}
                        </li>
                        <li v-if="charter.locus.from" title="Folios">
                            <BookOpen :size="15" aria-hidden="true" />
                            <span class="sr-only">Folios</span>{{ charter.locus.from
                            }}<template v-if="charter.locus.to">–{{ charter.locus.to }}</template>
                        </li>
                        <li title="Date">
                            <CalendarDays :size="15" aria-hidden="true" />
                            <span class="sr-only">Date</span>
                            <time :datetime="charter.date.when">{{ formatDateHuman(charter.date) || "undated" }}</time>
                        </li>
                    </ul>
                </div>
                <h1>{{ charter.title }}</h1>
                <div v-if="actionTypes.length" class="action-badges" aria-label="Actions in this charter">
                    <button
                        v-for="t in actionTypes"
                        :key="t"
                        type="button"
                        class="action-badge"
                        :class="{ lit: badgeLit(t) }"
                        :title="`Jump to the next “${label(t)}”`"
                        @mouseenter="hoverTypes = [t]"
                        @mouseleave="hoverTypes = []"
                        @click="nextOccurrence(t)"
                    >
                        {{ label(t) }}
                    </button>
                </div>
                <div class="legend" role="group" aria-label="Highlighting">
                    <button
                        v-for="l in legend"
                        :key="l.key"
                        type="button"
                        class="legend-item"
                        :class="[`legend-${l.key}`, { off: !isOn(l.key) }]"
                        :aria-pressed="isOn(l.key)"
                        @click="toggle(l.key)"
                    >
                        <span class="swatch" aria-hidden="true" />{{ l.label }}
                    </button>
                    <button
                        type="button"
                        class="legend-item toggle-btn line-toggle"
                        :class="{ off: !lines }"
                        :aria-pressed="lines"
                        :title="lines ? 'Line breaks as in the manuscript' : 'Running text'"
                        @click="lines = !lines"
                    >
                        <WrapText :size="15" aria-hidden="true" />
                        Line breaks
                    </button>
                    <button
                        type="button"
                        class="legend-item toggle-btn glossary-toggle"
                        :class="{ off: panel !== 'glossary' }"
                        :aria-pressed="panel === 'glossary'"
                        aria-controls="glossary"
                        @click="togglePanel('glossary')"
                    >
                        <BookText :size="15" aria-hidden="true" />
                        Glossary
                    </button>
                    <button
                        type="button"
                        class="legend-item toggle-btn source-toggle"
                        :class="{ off: panel !== 'source' }"
                        :aria-pressed="panel === 'source'"
                        aria-controls="source"
                        @click="togglePanel('source')"
                    >
                        <ScrollText :size="15" aria-hidden="true" />
                        Source
                    </button>
                </div>
                <div v-if="foreignPage" class="foreign-page" role="status">
                    <p>
                        <strong>fol. {{ foreignPage }}</strong>
                        {{ untranscribed ? "has no transcription in this charter." : "is not part of this charter." }}
                        <template v-if="otherCharters.length">
                            On this page:
                            <template v-for="(c, i) in otherCharters" :key="c.id">
                                <template v-if="i">, </template>
                                <NuxtLink
                                    :to="{ path: `/charters/${c.id}`, query: { page: foreignPage } }"
                                    :title="c.title"
                                >
                                    {{ c.collection }} no. {{ c.number }}
                                </NuxtLink>
                            </template>
                        </template>
                        <template v-else-if="sheetCharters"> No transcribed charter on this page. </template>
                    </p>
                    <button type="button" class="toggle-btn" @click="selectPage(charter.pages[0]!.label)">
                        <Undo2 :size="15" aria-hidden="true" />
                        Back to fol. {{ charter.pages[0]?.label }}
                    </button>
                </div>
            </header>

            <component :is="'style'" v-if="hoverCss">{{ hoverCss }}</component>
            <div
                class="tei-container"
                @mouseover="onTextOver"
                @mouseleave="onTextLeave"
                @click="onTextClick"
                @keydown="onTextKey"
            >
                <TeiText :charter="charter" :lines="lines" />
            </div>

            <footer class="charter-footer">
                <dl>
                    <div v-if="manuscriptLine">
                        <dt>Manuscript</dt>
                        <dd>{{ manuscriptLine }}</dd>
                    </div>
                    <div v-for="(r, i) in charter.edition.resp" :key="i">
                        <dt>{{ r.resp || "Responsibility" }}</dt>
                        <dd>{{ r.name }}</dd>
                    </div>
                    <div v-if="charter.edition.funder">
                        <dt>Funded by</dt>
                        <dd>
                            <a
                                v-if="charter.edition.funder.ref"
                                :href="charter.edition.funder.ref"
                                rel="noopener"
                                target="_blank"
                            >
                                {{ charter.edition.funder.name }}
                            </a>
                            <template v-else>{{ charter.edition.funder.name }}</template>
                        </dd>
                    </div>
                    <div v-if="charter.referencedBy?.length">
                        <dt>Referenced in</dt>
                        <dd class="referenced-by">
                            <NuxtLink v-for="r in charter.referencedBy" :key="r.id" :to="`/charters/${r.id}`">
                                {{ r.title || r.id
                                }}<span v-if="formatDate(r.date)" class="muted"> · {{ formatDate(r.date) }}</span>
                            </NuxtLink>
                        </dd>
                    </div>
                    <div v-if="charter.edition.publication?.length">
                        <dt>Publication</dt>
                        <dd><TeiNodes :nodes="charter.edition.publication" /></dd>
                    </div>
                </dl>
            </footer>
        </section>
    </article>
</template>

<script setup lang="ts">
import { BookOpen, BookText, CalendarDays, Languages, Library, ScrollText, Undo2, WrapText, X } from "lucide-vue-next"
import type { FacsimileCharter } from "#shared/types"

// Self-contained view (loads its own data by id) so it can later be rendered
// as a route *or* as a layer of the page stack.
const props = defineProps<{ id: string }>()
const { data: charter, error } = await useCharter(() => props.id)
const { data: persons } = await usePersons()
const { data: places } = await usePlaces()
const { data: orgs } = await useOrgs()
const { toggle, isOn } = useLegend()
const legend = computed(() =>
    LEGEND.filter(
        (l) => (l.key !== "bible" || charter.value?.bibleRefs) && (l.key !== "charter" || charter.value?.charterRefs),
    ),
)

const route = useRoute()
const router = useRouter()
const replaceQuery = (q: Record<string, string | undefined>) => router.replace({ query: { ...route.query, ...q } })

// ---- line breaks (URL: ?view=running) ------------------------------------------
const lines = computed({
    get: () => route.query.view !== "running",
    set: (v) => replaceQuery({ view: v ? undefined : "running" }),
})

// ---- facsimile page (URL: ?page=3r), synced with the transcript scroll ---------
const transcript = ref<HTMLElement>()
const head = ref<HTMLElement>()
const currentPage = computed({
    get: () => (route.query.page as string) || charter.value?.pages[0]?.label,
    set: (v) => {
        if (v !== currentPage.value) replaceQuery({ page: v === charter.value?.pages[0]?.label ? undefined : v })
    },
})

// a page picked in the pager or text is not overridden by the scroll that follows it
let pickedAt = 0
function selectPage(label: string) {
    pickedAt = performance.now()
    currentPage.value = label
    // the page break, or the placeholder line of pages without transcription that holds it
    const pane = transcript.value
    const pb =
        pane?.querySelector<HTMLElement>(`.tei-pb:not(.tei-gap)[data-page="${CSS.escape(label)}"]`) ??
        [...(pane?.querySelectorAll<HTMLElement>(".tei-gap[data-pages]") ?? [])].find((el) =>
            el.dataset.pages!.split(" ").includes(label),
        )
    const first = charter.value?.pages[0]?.label === label
    if (pb && !first) pb.scrollIntoView({ block: "start" })
    else if (first) {
        pane?.scrollTo({ top: 0 })
        if (window.matchMedia("(max-width: 899px)").matches) window.scrollTo({ top: 0 })
    }
}

let raf = 0
function syncPage() {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
        if (performance.now() - pickedAt < 800) return
        const pane = transcript.value
        const pages = charter.value?.pages ?? []
        if (!pane || !pages.length) return
        const known = new Set(pages.map((p) => p.label))
        const headBottom = head.value?.getBoundingClientRect().bottom ?? 0
        const line = headBottom + (window.innerHeight - headBottom) * 0.35
        let label = pages[0]!.label
        for (const pb of pane.querySelectorAll<HTMLElement>(".tei-pb[data-page]")) {
            if (pb.getBoundingClientRect().top > line) break
            const run = pb.dataset.pages?.split(" ")
            // in a run of pages without transcription, keep the page picked in the viewer
            if (run) label = run.includes(currentPage.value ?? "") ? currentPage.value! : run[0]!
            else if (known.has(pb.dataset.page!)) label = pb.dataset.page!
        }
        if (label !== currentPage.value) currentPage.value = label
    })
}

// pages of the whole manuscript that are not part of this charter: the transcript side
// says so and links the charters on that page (charters from the viewer's page list)
const sheetCharters = ref<FacsimileCharter[] | null>(null)
const foreignPage = computed(() =>
    charter.value && currentPage.value && !charter.value.pages.some((p) => p.label === currentPage.value)
        ? currentPage.value
        : null,
)
const otherCharters = computed(() => (sheetCharters.value ?? []).filter((c) => c.id !== props.id))
// a page of this charter's manuscript that it has no transcription for (listed in the text)
const untranscribed = computed(() => {
    const c = charter.value
    const page = foreignPage.value
    return !!c && !!page && [...c.pages.flatMap((p) => p.gapBefore ?? []), ...(c.gapAfter ?? [])].includes(page)
})

// ---- action highlighting --------------------------------------------------------
const actionTypes = computed(() => [...new Set(charter.value?.actions.flatMap((a) => a.types) ?? [])])
const hoverTypes = ref<string[]>([])
const current = ref<{ type?: string; el: HTMLElement; index: number } | null>(null)
let hoverEl: HTMLElement | null = null

const typesOf = (el: HTMLElement) => (el.dataset.types ?? "").split(/\s+/).filter(Boolean)
const badgeLit = (t: string) =>
    hoverTypes.value.includes(t) ||
    current.value?.type === t ||
    (!current.value?.type && current.value && typesOf(current.value.el).includes(t))

const actionEls = () => [...(transcript.value?.querySelectorAll<HTMLElement>(".tei-action") ?? [])]
const storageKey = () => `monastic-economies:selected-action:${props.id}`

function setCurrent(next: typeof current.value) {
    current.value?.el.classList.remove("is-current")
    current.value = next
    next?.el.classList.add("is-current")
    // remember the selection per charter (position among all action passages)
    try {
        if (next)
            localStorage.setItem(
                storageKey(),
                JSON.stringify({ type: next.type, index: next.index, pos: actionEls().indexOf(next.el) }),
            )
        else localStorage.removeItem(storageKey())
    } catch {
        /* storage unavailable */
    }
}

function restoreSelection() {
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey()) ?? "null")
        const el = saved && actionEls()[saved.pos]
        if (el) {
            current.value = { type: saved.type ?? undefined, el, index: saved.index ?? -1 }
            el.classList.add("is-current")
        }
    } catch {
        /* ignore */
    }
}

/** Badge click: jump to the next occurrence of this action type. */
function nextOccurrence(t: string) {
    const all = actionEls().filter((el) => typesOf(el).includes(t))
    if (!all.length) return
    const index = current.value?.type === t ? (current.value.index + 1) % all.length : 0
    const el = all[index]!
    setCurrent({ type: t, el, index })
    el.scrollIntoView({ block: "center", behavior: "smooth" })
}

function onTextOver(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".tei-action")
    if (el === hoverEl) return
    hoverEl?.classList.remove("is-hover")
    hoverEl = el
    el?.classList.add("is-hover")
    hoverTypes.value = el ? typesOf(el) : []
}
function onTextLeave() {
    hoverEl?.classList.remove("is-hover")
    hoverEl = null
    hoverTypes.value = []
}
function onTextClick(e: MouseEvent) {
    const target = e.target as HTMLElement
    const pb = target.closest<HTMLElement>(".tei-pb[data-page]")
    if (pb) return selectPage(pb.dataset.page!)
    if (target.closest("a")) return
    // tap on an action (mobile): pin it, tap again elsewhere to clear
    const el = target.closest<HTMLElement>(".tei-action")
    setCurrent(el && el !== current.value?.el ? { el, index: -1 } : null)
}
function onTextKey(e: KeyboardEvent) {
    const pb = (e.target as HTMLElement).closest<HTMLElement>(".tei-pb[data-page]")
    if (pb && (e.key === "Enter" || e.key === " ")) {
        e.preventDefault()
        selectPage(pb.dataset.page!)
    }
}
// any other click clears a pinned occurrence
function onDocClick(e: MouseEvent) {
    const t = e.target as HTMLElement
    if (
        current.value &&
        !t.closest(".action-badge") &&
        !t.closest(".tei-text") &&
        !t.closest(".charter-head") &&
        !t.closest(".side-panel")
    )
        setCurrent(null)
}

/** CSS for "highlight all spans of the hovered badge type" (data-types is a token list). */
const hoverCss = computed(() =>
    hoverTypes.value.length && !hoverEl
        ? hoverTypes.value.map((t) => `.tei-action[data-types~="${CSS.escape(t)}"]`).join(",") +
          "{background:var(--hl)}"
        : "",
)

onMounted(() => {
    transcript.value?.addEventListener("scroll", syncPage, { passive: true })
    window.addEventListener("scroll", syncPage, { passive: true })
    document.addEventListener("click", onDocClick)
    syncPage()
    restoreSelection()
})
onBeforeUnmount(() => {
    transcript.value?.removeEventListener("scroll", syncPage)
    window.removeEventListener("scroll", syncPage)
    document.removeEventListener("click", onDocClick)
})
watch(
    () => props.id,
    () => {
        current.value?.el.classList.remove("is-current")
        current.value = null
        nextTick(restoreSelection)
    },
)

// ---- side panels over the facsimile: glossary (persons, places, organisations of
// this charter) and source description (sourceDesc). One at a time.
type Panel = "glossary" | "source"
const panel = ref<Panel | null>(null)
const togglePanel = (p: Panel) => (panel.value = panel.value === p ? null : p)

// ---- manuscript ------------------------------------------------------------------
const manuscriptLine = computed(() => {
    const m = charter.value?.manuscript
    if (!m) return ""
    const where = [m.repository, m.settlement, m.country].filter(Boolean).join(", ")
    return [where, [m.idno, m.name && `(${m.name})`].filter(Boolean).join(" ")].filter(Boolean).join(" · ")
})
const manuscriptTitle = computed(() => `Manuscript: ${manuscriptLine.value}`)

// ---- entity lists ---------------------------------------------------------------
const entities = computed(() => {
    const c = charter.value
    if (!c) return { persons: [], places: [], orgs: [] }
    const group = (kind: string) => {
        const m = new Map<string, Set<string>>()
        for (const x of c.mentions.filter((x) => x.kind === kind)) {
            if (!m.has(x.ref)) m.set(x.ref, new Set())
            if (x.role) m.get(x.ref)!.add(x.role)
        }
        return [...m].map(([id, roles]) => ({ id, roles: [...roles] }))
    }
    return { persons: group("person"), places: group("place"), orgs: group("org") }
})
</script>

<style scoped>
.pane.transcript {
    overflow: none !important;
    display: flex;
    flex-direction: column;
    padding: 0;
}

@media (max-width: 899px) {
    .pane.transcript {
        overflow: visible;
    }
}

.facsimile {
    padding: 0;
    overflow: hidden;
}

@media (max-width: 899px) {
    .pane.facsimile {
        height: 60vh;
    }
}

/* sticky charter header with action badges and legend */
.charter-head {
    /* position: sticky; */
    top: calc(-1 * var(--space-6));
    z-index: 3;
    background: var(--bg);
    /* reach over the padding of the pane */
    /* margin: calc(-1 * var(--space-6)) calc(-1 * var(--space-5)) var(--space-4); */
    padding: var(--space-6) var(--space-5) 0.6rem;
    border-bottom: var(--border-line);
}

.charter-head h1 {
    font-size: 1.5rem;
    margin-bottom: 0.2rem;
}

@media (max-width: 899px) {
    .charter-head {
        top: var(--header-h);
        margin-top: 0;
        padding-top: 0.6rem;
    }

    .charter-head .eyebrow {
        display: none;
    }

    .charter-head h1 {
        font-size: 1.1rem;
    }

    .legend {
        gap: 0.2rem 0.8rem;
    }

    .legend-item {
        font-size: 0.75rem;
    }
}

.action-badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) 0.9rem;
    margin: 0.3rem 0;
}

.action-badge {
    font: 600 0.68rem var(--font-ui);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
    background: none;
    border: 0;
    padding: 0.1rem var(--space-1);
    margin: 0 -0.25rem;
    border-radius: var(--radius-sm);
    cursor: pointer;
}

.action-badge.lit {
    background: var(--hl);
    color: var(--text);
}

.legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem var(--space-4);
    margin-top: var(--space-2);
    padding-top: var(--space-2);
    border-top: var(--border-dashed);
}

.legend-item {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font: 0.8rem var(--font-ui);
    background: none;
    cursor: pointer;
}

/* the toggle buttons (line breaks, glossary, source) keep the .toggle-btn pill */
.legend-item:not(.toggle-btn) {
    color: var(--text);
    border: 0;
    padding: 0.1rem 0;
}

.legend-item.off:not(.toggle-btn) {
    color: var(--muted);
    text-decoration: line-through;
}

.legend-item .swatch {
    width: 0.8rem;
    height: 0.8rem;
    border-radius: var(--radius-xs);
}

.legend-item.off .swatch {
    opacity: 0.3;
}

.legend-person .swatch {
    background: var(--person);
}

.legend-place .swatch {
    background: var(--place);
}

.legend-org .swatch {
    background: var(--org);
}

.legend-bible .swatch {
    background: var(--bible);
}

.legend-charter .swatch {
    background: var(--charter-ref);
}

.legend-action .swatch {
    background: var(--action-bg);
    border: 1px solid var(--muted);
}

.line-toggle {
    margin-left: auto;
}

/* first header row: eyebrow left, manuscript / date / folios / language right */
.head-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem var(--space-4);
    flex-wrap: wrap;
}

.meta-items {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem var(--space-4);
    margin: 0 0 0 auto;
    padding: 0;
    list-style: none;
    font-size: 0.8rem;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
}

.meta-items li {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    white-space: nowrap;
}

/* edition / manuscript footer below the transcript */
.charter-footer {
    padding: var(--space-6) var(--space-5);
    border-top: var(--border-line);
    font-size: 0.82rem;
    color: var(--muted);
}

.charter-footer dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.35rem var(--space-5);
    margin: 0;
}

.charter-footer dl > div {
    display: contents;
}

.charter-footer dt {
    font-size: 0.72rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    padding-top: 0.1rem;
}

.charter-footer dd {
    margin: 0;
    color: var(--text);
}

.referenced-by {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
}

.charter-footer dd :deep(.tei-p) {
    display: block;
}

@media (max-width: 599px) {
    .charter-footer dl {
        grid-template-columns: 1fr;
    }

    .charter-footer dd {
        margin-bottom: var(--space-2);
    }
}

/* side panels (glossary, source description): slide in over the facsimile */
.facsimile {
    position: relative;
}

.side-panel {
    position: absolute;
    inset: 0;
    z-index: 5;
    overflow: auto;
    background: var(--bg);
    border-right: var(--border-line);
    padding: var(--space-4) var(--space-5) var(--space-8);
    box-shadow: 4px 0 16px rgb(0 0 0 / 0.08);
}

.side-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    position: sticky;
    top: calc(-1 * var(--space-4));
    background: var(--bg);
    /* reach over the padding of the panel */
    margin: calc(-1 * var(--space-4)) calc(-1 * var(--space-5)) var(--space-2);
    padding: var(--space-4) var(--space-5) var(--space-2);
    border-bottom: var(--border-line);
}

.side-panel-head h2 {
    margin: 0;
}

/* also the headings inside <SourceDescription> */
.side-panel :deep(h3) {
    font-size: 0.8rem;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--muted);
    margin: 1.2rem 0 0.3rem;
}

.slide-enter-active,
.slide-leave-active {
    transition:
        transform 0.25s ease,
        opacity 0.25s ease;
}

.slide-enter-from,
.slide-leave-to {
    transform: translateX(-100%);
    opacity: 0.6;
}

@media (max-width: 899px) {
    .side-panel {
        position: fixed;
        inset: var(--header-h) 0 0 0;
    }
}

@media (prefers-reduced-motion: reduce) {
    .slide-enter-active,
    .slide-leave-active {
        transition: none;
    }
}

.entities ul {
    padding-left: 1.1rem;
    margin: 0.3rem 0;
}

/* charter view: the facsimile shows a manuscript page that is not part of this charter */
.foreign-page {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
    margin-top: var(--space-3);
    padding: var(--space-2) var(--space-3);
    font: 0.85rem var(--font-ui);
    color: var(--muted);
    background: var(--action-bg);
    border-radius: var(--radius-md);
}

.foreign-page p {
    margin: 0;
}

.foreign-page strong {
    color: var(--text);
}

.foreign-page .toggle-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font: inherit;
    background: none;
    cursor: pointer;
}
</style>
