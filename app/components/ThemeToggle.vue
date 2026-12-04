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

// The theme is data-theme on <html>: set before the first paint from the stored choice,
// else the system setting (see nuxt.config). Without a stored choice it follows the system
// while the page is open; a click switches to the other theme and stores it.
const STORAGE_KEY = "monastic-economies:theme"
const dark = ref(false)
let media: MediaQueryList | undefined

function stored() {
    try {
        const t = localStorage.getItem(STORAGE_KEY)
        return t === "light" || t === "dark" ? t : null
    } catch {
        return null
    }
}

function apply(theme: "light" | "dark") {
    document.documentElement.dataset.theme = theme
    dark.value = theme === "dark"
}

const followSystem = () => {
    if (!stored()) apply(media?.matches ? "dark" : "light")
}

function toggle() {
    const next = dark.value ? "light" : "dark"
    apply(next)
    try {
        localStorage.setItem(STORAGE_KEY, next)
    } catch {
        /* storage unavailable: still switch for this visit */
    }
}

onMounted(() => {
    media = window.matchMedia("(prefers-color-scheme: dark)")
    media.addEventListener("change", followSystem)
    dark.value = document.documentElement.dataset.theme === "dark"
})
onBeforeUnmount(() => media?.removeEventListener("change", followSystem))
</script>
