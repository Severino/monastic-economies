<template>
    <div v-for="t in tips" :key="t.id" class="graph-tip" :style="{ left: `${t.x}px`, top: `${t.y}px` }">
        <strong>{{ t.name }}</strong>
        <span>{{ t.alt }}</span>
    </div>
</template>

<script setup lang="ts">
// Name and alternate spellings of highlighted persons, laid over their label in a diagram (see usePersonSigma).
defineProps<{ tips: { id: string; x: number; y: number; name: string; alt: string }[] }>()
</script>

<style scoped>
/* name + alternate spellings over the label of a highlighted person (same type as the diagram labels) */
.graph-tip {
    position: absolute;
    z-index: 2;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 1px 4px 3px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-sm);
    background: var(--surface);
    box-shadow: 0 1px 6px rgb(0 0 0 / 0.15);
    font-family:
        system-ui,
        -apple-system,
        "Segoe UI",
        sans-serif;
    line-height: 1.25;
    white-space: nowrap;
    transform: translateX(-50%);
    pointer-events: none;
}

.graph-tip strong {
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
}

.graph-tip span {
    font-size: 11px;
    color: var(--muted);
}
</style>
