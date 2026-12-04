// "/"-separated paths relative to the data folder, the same in Node and in the desktop app.
// They may start with "../" (an index file linked from outside the data folder).

/** "a/b/../c/./d" -> "a/c/d"; keeps leading "..": "a/../../x" -> "../x" */
export function normalize(path: string): string {
    const out: string[] = []
    for (const part of path.split(/[\\/]+/)) {
        if (!part || part === ".") continue
        if (part === ".." && out.length && out[out.length - 1] !== "..") out.pop()
        else out.push(part)
    }
    return out.join("/")
}

export const join = (...parts: string[]) => normalize(parts.filter(Boolean).join("/"))

export const dirname = (path: string) => {
    const i = path.lastIndexOf("/")
    return i < 0 ? "" : path.slice(0, i)
}

export const basename = (path: string, ext = "") => {
    const name = path.slice(path.lastIndexOf("/") + 1)
    return ext && name.endsWith(ext) ? name.slice(0, -ext.length) : name
}
