<template>
    <div class="container import">
        <h1>Data</h1>

        <p v-if="!info && !running" class="lead">
            Choose the folder with the project's TEI files to read them into the app. It needs
            <code>xml/&lt;collection&gt;/*.xml</code> (one folder per collection, e.g. <code>xml/fulda</code>) and the
            index files in <code>indices/</code> or wherever the charters link to them. Facsimile images go into
            <code>images/</code> or <code>images/&lt;collection&gt;/</code>.
        </p>

        <section v-if="info" class="current">
            <p>
                Imported from <code>{{ info.source }}</code> on {{ formatTime(info.importedAt) }}
            </p>
            <p class="muted small">
                {{ info.stats.charters }} charters, {{ info.stats.persons }} persons, {{ info.stats.places }} places,
                {{ info.stats.orgs }} organisations, {{ info.images }} images, {{ info.stats.facsimiles }} IIIF
                manuscripts
            </p>
        </section>

        <div class="actions">
            <button v-if="info" class="btn" :class="{ disabled: running }" @click="run(info.source)">
                <RefreshCw :size="16" />
                Import again from this folder
            </button>
            <button class="btn" :class="{ disabled: running }" @click="choose">
                <FolderOpen :size="16" />
                {{ info ? "Import another folder…" : "Choose data folder…" }}
            </button>
            <button v-if="done" class="btn" @click="openSite">
                <ArrowRight :size="16" />
                Open the charters
            </button>
        </div>

        <p v-if="running" class="status" role="status">
            <LoaderCircle :size="16" class="spin" />
            {{ status }}
        </p>
        <p v-else-if="done" class="status ok" role="status">
            <CircleCheck :size="16" />
            Import finished.
        </p>
        <p v-if="failure" class="status failed" role="alert">
            <CircleX :size="16" />
            {{ failure }}
        </p>

        <section v-if="issues.length" class="report">
            <h2>Report</h2>
            <p class="muted small">
                Problems in the data. Errors stop the import only when a file cannot be read or parsed; everything else
                is imported, broken references show as plain text.
            </p>
            <ul class="errors">
                <li v-for="(e, i) in errors" :key="i">
                    <span class="file">{{ e.file }}</span>
                    {{ e.message }}
                </li>
            </ul>
            <details v-for="g in warnings" :key="g.kind">
                <summary>
                    <span class="count">{{ g.items.length }}×</span>
                    {{ g.kind }}
                </summary>
                <ul>
                    <li v-for="(w, i) in g.items" :key="i">
                        <span class="file">{{ w.file }}</span>
                        {{ w.message }}
                    </li>
                </ul>
            </details>
        </section>
    </div>
</template>

<script setup lang="ts">
import { ArrowRight, CircleCheck, CircleX, FolderOpen, LoaderCircle, RefreshCw } from "lucide-vue-next"
import type { BuildIssue } from "#shared/types"
import { groupWarnings } from "#shared/build-data/build"
import { ImportError, dataInfo, importFolder, pickFolder, type ImportInfo } from "./desktop"

useHead({ title: "Data · Monastic Economies" })

const info = ref<ImportInfo | null>(null)
const running = ref(false)
const status = ref("")
const done = ref(false)
const failure = ref("")
// the report of the last import, or of the failed attempt
const issues = ref<BuildIssue[]>([])

onMounted(async () => {
    info.value = await dataInfo()
    issues.value = info.value?.issues ?? []
})

const errors = computed(() => issues.value.filter((i) => i.level === "error"))
const warnings = computed(() => groupWarnings(issues.value))

async function choose() {
    const folder = await pickFolder()
    if (folder) await run(folder)
}

async function run(folder: string) {
    running.value = true
    done.value = false
    failure.value = ""
    status.value = "Starting"
    try {
        info.value = await importFolder(folder, (m) => (status.value = m))
        issues.value = info.value.issues
        done.value = true
    } catch (e) {
        failure.value = e instanceof Error ? e.message : String(e)
        issues.value = e instanceof ImportError ? e.issues : []
    } finally {
        running.value = false
    }
}

// a full reload, so no page keeps data from before the import
const openSite = () => reloadNuxtApp({ path: "/charters" })

const formatTime = (iso: string) =>
    new Date(iso).toLocaleString("en", {
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    })
</script>

<style scoped>
.import {
    max-width: 52rem;
}

.lead {
    line-height: 1.6;
}

code {
    font-size: 0.9em;
    overflow-wrap: anywhere;
}

.current p {
    margin: var(--space-1) 0;
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin: var(--space-5) 0;
}

.status {
    display: flex;
    align-items: center;
    gap: var(--space-2);
}

.status.ok {
    color: var(--place);
}

.status.failed {
    color: var(--red);
}

.spin {
    animation: spin 1s linear infinite;
}

@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}

.report {
    margin-top: var(--space-8);
}

.report h2 {
    margin-bottom: var(--space-1);
}

.report ul {
    margin: var(--space-2) 0;
    padding-left: var(--space-5);
    font-size: 0.9rem;
}

.errors li {
    color: var(--red);
}

.report details {
    padding: var(--space-2) 0;
    border-bottom: var(--border-line);
}

.report summary {
    cursor: pointer;
}

.report .count {
    color: var(--muted);
}

.report .file {
    color: var(--muted);
    margin-right: var(--space-1);
}
</style>
