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
