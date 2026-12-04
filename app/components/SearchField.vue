<template>
    <label class="search-field">
        <Search :size="18" class="search-icon" />
        <input v-model="model" type="search" :placeholder="placeholder" :aria-label="label" />
    </label>
</template>

<script setup lang="ts">
import { Search } from "lucide-vue-next"

// Search box with a magnifier icon, full width. Used by the charter catalog and the persons list.
const model = defineModel<string>({ required: true })
defineProps<{ placeholder?: string; label: string }>()
</script>

<style scoped>
.search-field {
    position: relative;
    display: block;
}

.search-field .search-icon {
    position: absolute;
    left: 0.65rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--muted);
    pointer-events: none;
}

.search-field input[type="search"] {
    width: 100%;
    padding-left: 2.2rem;
}
</style>
