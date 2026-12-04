// Desktop app: links to other sites open in the system browser instead of the app window.
export default defineNuxtPlugin(() => {
    if (!isDesktop) return
    document.addEventListener("click", async (e) => {
        const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
        if (!a || e.defaultPrevented) return
        const url = new URL(a.href, location.href)
        if (url.origin === location.origin || !/^https?:$/.test(url.protocol)) return
        e.preventDefault()
        const { openUrl } = await import("@tauri-apps/plugin-opener")
        await openUrl(url.href)
    })
})
