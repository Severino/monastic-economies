/**
 * References to other charters: <ref type="charter" target="OTHER_CHARTER.xml">…</ref>.
 *
 * @target names the charter's XML file, relative to the referring charter (e.g. "012.xml",
 * "../farfa/012.xml"); a charter id ("fulda-012") is accepted too. When the path does not
 * match, the file name is looked up in the referring charter's collection, then in all
 * collections (if it is unique there). The build stores the charter it found on the node
 * (`TeiNode.l`); unresolved references stay plain text and are reported.
 */
import type { CharterRef, TeiNode } from "../types"
import { basename, dirname, join } from "./paths"

/** true for <ref type="charter"> (also with further types) */
export const isCharterRef = (n: Exclude<TeiNode, string>) =>
    n.t === "ref" && /(^|\s)charter(\s|$)/.test(n.a?.type ?? "")

export interface CharterFiles {
    /** charter id -> XML file (data path) */
    byId: Map<string, string>
    /** charter id -> what the link shows on hover */
    info: Map<string, CharterRef>
}

export class CharterRefResolver {
    private byFile = new Map<string, string>()
    private byName = new Map<string, string[]>()

    constructor(private charters: CharterFiles) {
        for (const [id, file] of charters.byId) {
            this.byFile.set(file, id)
            const name = basename(file, ".xml").toLowerCase()
            this.byName.set(name, [...(this.byName.get(name) ?? []), id])
        }
    }

    /** the charter id a target names, or an error */
    resolve(target: string, fromFile: string, collection: string): { id: string } | { error: string } {
        const t = target.trim().split(/\s+/)[0]!.split("#")[0]!.replace(/^\.\//, "")
        if (!t) return { error: "has no @target" }
        if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return { error: "is a URL, not a charter file" }
        const byPath = this.byFile.get(join(dirname(fromFile), t))
        if (byPath) return { id: byPath }
        if (this.charters.byId.has(t)) return { id: t }
        const name = basename(t.replace(/\\/g, "/"), ".xml").toLowerCase()
        const own = `${collection}-${name}`
        if (this.charters.byId.has(own)) return { id: own }
        const ids = this.byName.get(name) ?? []
        if (ids.length === 1) return { id: ids[0]! }
        if (ids.length > 1) return { error: `is ambiguous (${ids.join(", ")})` }
        return { error: "names no charter" }
    }

    /**
     * Finds the charter references in a tree and stores the charter on them (node.l).
     * Returns the ids of the charters referenced (with repeats).
     */
    mark(
        nodes: TeiNode[] | undefined,
        from: { file: string; collection: string },
        issue: (message: string) => void,
    ): string[] {
        const found: string[] = []
        const walk = (ns: TeiNode[]) => {
            for (const n of ns) {
                if (typeof n === "string") continue
                if (isCharterRef(n)) {
                    const target = n.a?.target ?? ""
                    const r = this.resolve(target, from.file, from.collection)
                    if ("error" in r) issue(`charter reference "${target}" ${r.error}`)
                    else {
                        n.l = this.charters.info.get(r.id)!
                        found.push(r.id)
                    }
                }
                if (n.c) walk(n.c)
            }
        }
        if (nodes) walk(nodes)
        return found
    }
}
