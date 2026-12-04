// Desktop app: until a data folder has been imported, every page leads to the import page.
let imported: Promise<boolean> | undefined

export default defineNuxtRouteMiddleware(async (to) => {
    if (!isDesktop || to.path === "/import") return
    imported ??= import("~/desktop/desktop").then(({ dataInfo }) => dataInfo().then((info) => !!info))
    if (!(await imported)) return navigateTo("/import")
})
