<template>
    <div class="tei-text" :class="[{ 'tei-running': !lines }, hidden.map((k) => `off-${k}`)]">
        <TeiNodes :nodes="charter.body" />
        <component :is="gapLine(charter.gapAfter)" v-if="charter.gapAfter?.length" />
        <ol v-if="noteIds.length" class="tei-notes">
            <li v-for="id in noteIds" :id="`note-${id}`" :key="id">
                <TeiNodes :nodes="charter.notes[id]!" />
                <a :href="`#anchor-${id}`" class="back" aria-label="back to text">↩</a>
            </li>
        </ol>
    </div>
</template>

<script setup lang="ts">
import type { Charter, EntityKind } from "#shared/types"
import { TEI_CONTEXT, gapLine } from "./TeiNodes"

const props = defineProps<{ charter: Charter; lines?: boolean }>()

const kinds = computed(() => {
    const k: Record<string, EntityKind> = {}
    for (const m of props.charter.mentions) k[m.ref] = m.kind
    return k
})
const noteIds = computed(() => Object.keys(props.charter.notes))
const { hidden } = useLegend()

provide(
    TEI_CONTEXT,
    reactive({
        kinds,
        notes: noteIds,
        lines: computed(() => props.lines ?? true),
        gaps: computed(() =>
            Object.fromEntries(props.charter.pages.filter((p) => p.gapBefore).map((p) => [p.label, p.gapBefore!])),
        ),
    }),
)
</script>

<style scoped>
.tei-text {
    font-family: var(--font-text);
    font-size: 1.08rem;
    line-height: 1.9;
}

.tei-running :deep(.tei-div),
.tei-running :deep(.tei-ab) {
    display: block !important;
}

/* room for the line numbers */
.tei-text:not(.tei-running) {
    padding-left: 2.6em;
}

.tei-text > :deep(.tei-pb:first-child) {
    margin-top: 0;
}

/* legend toggles */
.off-person :deep(.tei-person),
.off-place :deep(.tei-place),
.off-org :deep(.tei-org) {
    color: inherit;
    font-weight: inherit;
}

.off-bible :deep(.tei-bible:not([aria-expanded="true"])) {
    color: inherit;
}

.off-charter :deep(.tei-charter-ref) {
    color: inherit;
}

.off-action :deep(.tei-action:not(.is-hover):not(.is-current)) {
    background: none;
}

.tei-notes {
    margin-top: var(--space-8);
    padding-top: var(--space-4);
    border-top: var(--border-line);
    font-size: 0.92rem;
    line-height: 1.6;
}

.tei-notes li {
    margin-bottom: var(--space-2);
}

.tei-notes li:target {
    background: var(--hl);
}

.tei-notes .back {
    text-decoration: none;
    margin-left: 0.3em;
}
</style>
