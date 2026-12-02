<script setup lang="ts">
// Select with a text filter: a button opens a popover with a search box and the matching options.
import { Check, ChevronDown, X } from "lucide-vue-next"
import { markParts, matchesAll, queryTerms } from "#shared/search"

export interface FilterOption {
    value: string
    label: string
}

const props = defineProps<{
    modelValue: string
    options: FilterOption[]
    /** label of the empty value, e.g. "All persons" */
    allLabel: string
    ariaLabel: string
}>()
const emit = defineEmits<{ "update:modelValue": [value: string] }>()

const open = ref(false)
const query = ref("")
const active = ref(0)
const root = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const id = useId()

const current = computed(() => props.options.find((o) => o.value === props.modelValue))
const terms = computed(() => queryTerms(query.value))
// the "all" entry stays first while nothing is typed
const items = computed<FilterOption[]>(() => {
    const t = terms.value
    if (!t.length) return [{ value: "", label: props.allLabel }, ...props.options]
    return props.options.filter((o) => matchesAll(o.label, t))
})

async function show() {
    open.value = true
    query.value = ""
    active.value = Math.max(
        0,
        items.value.findIndex((o) => o.value === props.modelValue),
    )
    await nextTick()
    input.value?.focus()
    scrollToActive()
}
function hide(focusButton = false) {
    open.value = false
    if (focusButton) root.value?.querySelector<HTMLButtonElement>(".fs-button")?.focus()
}
// choosing the selected option again clears the filter
function choose(o: FilterOption | undefined) {
    if (!o) return
    emit("update:modelValue", o.value === props.modelValue ? "" : o.value)
    hide(true)
}
function clear() {
    emit("update:modelValue", "")
    hide(true)
}
function scrollToActive() {
    list.value?.children[active.value]?.scrollIntoView({ block: "nearest" })
}
function move(d: number) {
    const n = items.value.length
    if (!n) return
    active.value = (active.value + d + n) % n
    nextTick(scrollToActive)
}
watch(query, () => (active.value = 0))

function onKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown") move(1)
    else if (e.key === "ArrowUp") move(-1)
    else if (e.key === "Enter") choose(items.value[active.value])
    else if (e.key === "Escape") hide(true)
    else if (e.key === "Tab") hide()
    else return
    e.preventDefault()
}

// close when clicking or focusing outside
function onOutside(e: Event) {
    if (open.value && !root.value?.contains(e.target as Node)) hide()
}
onMounted(() => {
    document.addEventListener("pointerdown", onOutside)
    document.addEventListener("focusin", onOutside)
})
onBeforeUnmount(() => {
    document.removeEventListener("pointerdown", onOutside)
    document.removeEventListener("focusin", onOutside)
})
</script>

<template>
    <div ref="root" class="filter-select" :class="{ open, set: !!modelValue }">
        <button
            type="button"
            class="fs-button"
            :aria-label="ariaLabel"
            aria-haspopup="listbox"
            :aria-expanded="open"
            @click="open ? hide() : show()"
            @keydown.down.prevent="show()"
        >
            <span class="fs-value">{{ current?.label ?? allLabel }}</span>
            <ChevronDown :size="16" class="fs-chevron" />
        </button>
        <button
            v-if="modelValue"
            type="button"
            class="fs-clear"
            :aria-label="`Clear ${ariaLabel.toLowerCase()} filter`"
            title="Clear"
            @click="clear"
        >
            <X :size="15" />
        </button>
        <div v-if="open" class="fs-popover">
            <input
                ref="input"
                v-model="query"
                type="search"
                class="fs-input"
                :placeholder="`Filter ${ariaLabel.toLowerCase()}s…`"
                role="combobox"
                aria-autocomplete="list"
                :aria-controls="`${id}-list`"
                :aria-activedescendant="items.length ? `${id}-opt-${active}` : undefined"
                @keydown="onKey"
            />
            <ul :id="`${id}-list`" ref="list" class="fs-list" role="listbox" :aria-label="ariaLabel">
                <li
                    v-for="(o, i) in items"
                    :id="`${id}-opt-${i}`"
                    :key="o.value"
                    role="option"
                    :aria-selected="o.value === modelValue"
                    :class="{ active: i === active, all: !o.value }"
                    @pointerenter="active = i"
                    @click="choose(o)"
                >
                    <Check v-if="o.value === modelValue" :size="14" class="fs-check" />
                    <span v-else class="fs-check" />
                    <span
                        ><template v-for="(p, j) in markParts(o.label, terms)" :key="j"
                            ><mark v-if="p.hit">{{ p.text }}</mark
                            ><template v-else>{{ p.text }}</template></template
                        ></span
                    >
                </li>
                <li v-if="!items.length" class="fs-empty" role="presentation">No matches</li>
            </ul>
        </div>
    </div>
</template>

<style scoped>
.filter-select {
    position: relative;
    min-width: 0;
}

.fs-button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem;
    width: 100%;
    padding: 0.45rem 0.6rem;
    border: var(--border-line);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--muted);
    font: inherit;
    text-align: left;
    cursor: pointer;
}

.filter-select.set .fs-button {
    border-color: var(--accent);
    color: var(--text);
}

.filter-select.set .fs-value {
    padding-right: 1.6rem;
}

.fs-clear {
    position: absolute;
    top: 50%;
    right: 1.9rem;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted);
    cursor: pointer;
}

.fs-clear:hover {
    background: var(--action-bg);
    color: var(--text);
}

.fs-button:hover,
.filter-select.open .fs-button {
    border-color: var(--accent);
}

.fs-value {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.fs-chevron {
    flex: none;
    color: var(--muted);
    transition: transform 0.15s ease;
}

.filter-select.open .fs-chevron {
    transform: rotate(180deg);
}

.fs-popover {
    position: absolute;
    z-index: 30;
    top: calc(100% + 4px);
    left: 0;
    right: 0;
    min-width: 14rem;
    padding: 0.4rem;
    border: var(--border-line);
    border-radius: var(--radius-lg);
    background: var(--surface);
    box-shadow: var(--shadow-lg);
}

.fs-input {
    width: 100%;
}

.fs-list {
    max-height: 16rem;
    overflow-y: auto;
    margin: 0.4rem 0 0;
    padding: 0;
    list-style: none;
}

.fs-list li {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.35rem var(--space-2);
    border-radius: var(--radius-sm);
    cursor: pointer;
}

.fs-list li.active {
    background: var(--action-bg);
}

.fs-list li.all {
    color: var(--muted);
}

.fs-list mark {
    background: var(--hl);
    color: inherit;
    border-radius: var(--radius-xs);
}

.fs-check {
    flex: none;
    width: 14px;
    color: var(--accent);
}

.fs-list .fs-empty {
    color: var(--muted);
    cursor: default;
}
</style>
