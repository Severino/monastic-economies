/**
 * Whether the dark theme is active: `data-theme="dark"` on <html> (set from the stored
 * choice or the system setting, see ThemeToggle). Only meaningful after mount; during SSR it is `false`.
 */
export function useDarkTheme() {
    const dark = ref(false)
    let observer: MutationObserver | undefined

    const sync = () => (dark.value = document.documentElement.dataset.theme === "dark")

    onMounted(() => {
        observer = new MutationObserver(sync)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
        sync()
    })
    onBeforeUnmount(() => observer?.disconnect())
    return dark
}
