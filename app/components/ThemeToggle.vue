<template>
    <button
        type="button"
        class="icon-btn theme-toggle"
        :aria-label="dark ? 'Switch to light mode' : 'Switch to dark mode'"
        :title="dark ? 'Switch to light mode' : 'Switch to dark mode'"
        @click="toggle"
    >
        <!-- the icon shows the current theme, the label what a click does -->
        <Moon v-if="dark" :size="18" aria-hidden="true" />
        <Sun v-else :size="18" aria-hidden="true" />
    </button>
</template>

<script setup lang="ts">
import { Moon, Sun } from "lucide-vue-next"

// Light unless the user picked dark: a click switches to the other theme and stores it;
// the stored choice is applied before the first paint (see nuxt.config).
const STORAGE_KEY = "monastic-economies:theme"
const dark = ref(false)

const sync = () => (dark.value = document.documentElement.dataset.theme === "dark")

function toggle() {
    const next = dark.value ? "light" : "dark"
    document.documentElement.dataset.theme = next
    try {
        localStorage.setItem(STORAGE_KEY, next)
    } catch {
        /* storage unavailable: still switch for this visit */
    }
    sync()
}

onMounted(sync)
</script>
