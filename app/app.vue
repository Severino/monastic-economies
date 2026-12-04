<template>
    <div class="app">
        <header class="site-header">
            <NuxtLink to="/" class="brand">Monastic Economies</NuxtLink>
            <nav>
                <NuxtLink to="/charters">Charters</NuxtLink>
                <NuxtLink to="/persons">Persons</NuxtLink>
                <NuxtLink to="/map">Map</NuxtLink>
                <NuxtLink v-if="desktop" to="/import"> Data </NuxtLink>
            </nav>
            <div class="header-actions">
                <ThemeToggle />
            </div>
        </header>
        <main>
            <NuxtPage />
        </main>
    </div>
</template>

<script setup lang="ts">
// the desktop app has an import page for the data
const desktop = isDesktop
</script>

<style scoped>
.site-header {
    display: flex;
    gap: var(--space-8);
    align-items: center;
    box-sizing: border-box;
    height: var(--header-h);
    padding: 0 var(--space-5);
    border-bottom: var(--border-line);
    background: var(--surface);
    position: sticky;
    top: 0;
    z-index: 10;
}

.site-header .brand {
    font-family: var(--font-text);
    font-size: 1.2rem;
    color: var(--text);
    text-decoration: none;
    font-weight: var(--font-weight-bold);
}

.site-header .header-actions {
    margin-left: auto;
    display: flex;
    align-items: center;
}

.site-header nav {
    display: flex;
    gap: var(--space-5);
}

.site-header nav a {
    text-decoration: none;
    color: var(--muted);
}

.site-header nav a.router-link-active {
    color: var(--accent);
}

@media (max-width: 30rem) {
    .site-header {
        gap: var(--space-4);
        padding: 0 var(--space-3);
    }

    .site-header nav {
        gap: var(--space-3);
    }
}
</style>
