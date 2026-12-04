/**
 * Bible references: <ref type="biblical" cRef="Rom. 3:4">…</ref>.
 *
 * The build looks the verses up in a plain-text Bible (assets/bible.txt, or bible.txt in the
 * data folder) and stores them on the node (`TeiNode.b`), so the site shows them without
 * loading the whole Bible. The text file has one verse per line, "Book C:V<tab or space>text";
 * lines before the first verse are the header (the first one names the version, e.g. "KJV").
 *
 * Book names may be abbreviated: "Rom." is the one book whose name starts with "Rom"
 * (spaces and dots ignored, case-insensitive; "I Cor." = "1 Cor."). An exact name wins over
 * a prefix ("John" is not "Jonah"); an abbreviation that fits several books is reported.
 *
 * Accepted forms: "Rom. 3:4", "Rom 3,4" (comma as chapter–verse separator when there is no
 * colon), "Rom. 3:4-6", "Rom. 3:4,7", "Rom. 3:31-4:2", "Ps. 23" (whole chapter),
 * "Ps. 23-24", and lists "Rom. 3:4; 5:1; 1 Cor. 13:4" (a part without a book keeps the
 * previous book).
 */
import type { BiblePassage, TeiNode } from "../types"

/** more verses than this in one reference is almost certainly a typo */
const MAX_VERSES = 200

/** abbreviations that are no prefix of the book's name, or that would be ambiguous */
const ALIASES: Record<string, string> = {
    mt: "Matthew",
    mk: "Mark",
    mc: "Mark",
    lk: "Luke",
    lc: "Luke",
    jn: "John",
    jo: "John",
    joh: "John",
    phil: "Philippians",
    phm: "Philemon",
    "1kgs": "1 Kings",
    "2kgs": "2 Kings",
    apoc: "Revelation",
    rev: "Revelation",
    cant: "Song of Solomon",
    psalms: "Psalm",
    ps: "Psalm",
}

export interface Bible {
    version: string
    books: string[]
    /** "Romans" -> chapter -> verse -> text */
    verses: Map<string, Map<number, Map<number, string>>>
}

export function parseBible(text: string): Bible {
    const bible: Bible = { version: "", books: [], verses: new Map() }
    const header: string[] = []
    for (const raw of text.replace(/^﻿/, "").split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        const m = /^(.+?)\s+(\d+):(\d+)\s+(.*)$/.exec(line)
        if (!m) {
            if (!bible.books.length) header.push(line)
            continue
        }
        const [, book, ch, v, verse] = m as unknown as [string, string, string, string, string]
        let chapters = bible.verses.get(book)
        if (!chapters) {
            bible.verses.set(book, (chapters = new Map()))
            bible.books.push(book)
        }
        let chapter = chapters.get(+ch)
        if (!chapter) chapters.set(+ch, (chapter = new Map()))
        chapter.set(+v, verse)
    }
    bible.version = header[0] ?? ""
    return bible
}

/** lower case, no spaces or dots, leading roman numeral as digit ("I Cor." -> "1cor") */
function bookKey(s: string) {
    return s
        .trim()
        .replace(/^(III|II|I)(?=[\s.]+\S)/i, (r) => String(r.length))
        .toLowerCase()
        .replace(/[\s.]+/g, "")
}

export class BibleLookup {
    private keys: { key: string; book: string }[]

    constructor(readonly bible: Bible) {
        this.keys = bible.books.map((book) => ({ key: bookKey(book), book }))
    }

    /** the book an abbreviation stands for, or the reason it does not resolve */
    book(abbr: string): { book: string } | { error: string } {
        const key = bookKey(abbr)
        if (!key) return { error: "no book" }
        const tryKey = (k: string) => {
            const exact = this.keys.find((b) => b.key === k)
            if (exact) return [exact.book]
            const alias = ALIASES[k]
            if (alias && this.bible.verses.has(alias)) return [alias]
            return this.keys.filter((b) => b.key.startsWith(k)).map((b) => b.book)
        }
        let found = tryKey(key)
        // Latin spelling: Ioh. = Joh., Ier. = Jer.
        if (!found.length && /^\d?i/.test(key)) found = tryKey(key.replace(/i/, "j"))
        if (found.length === 1) return { book: found[0]! }
        if (!found.length) return { error: `unknown book "${abbr.trim()}"` }
        return { error: `"${abbr.trim()}" fits several books (${found.join(", ")})` }
    }

    /** resolves a reference such as "Rom. 3:4-6; 5:1" */
    resolve(ref: string): BiblePassage | { error: string } {
        const s = ref.replace(/[‐-―]/g, "-").trim()
        const passage: BiblePassage = { ref: "", version: this.bible.version, verses: [] }
        const labels: string[] = []
        let book = ""
        let labelled = ""
        for (const part of s.split(";").map((p) => p.trim())) {
            if (!part) continue
            // book (may start with a number: "1 Cor.") followed by chapter/verse numbers
            const m = /^((?:[1-3]|I{1,3})?[\s.]*[^\d\s][^\d]*?)?\s*(\d[\d\s:,.\-]*)$/i.exec(part)
            if (!m) return { error: `cannot read "${part}"` }
            if (m[1]?.trim()) {
                const b = this.book(m[1])
                if ("error" in b) return b
                book = b.book
            }
            if (!book) return { error: `"${part}" names no book` }
            let spec = m[2]!.replace(/\s+/g, "").replace(/[.,]$/, "")
            // no colon: "3,4" is chapter 3 verse 4 (German style)
            if (!spec.includes(":")) spec = spec.replace(",", ":")
            const verses = this.verses(book, spec)
            if ("error" in verses) return { error: `${book} ${spec}: ${verses.error}` }
            passage.verses.push(...verses)
            labels.push(`${book === labelled ? "" : book + " "}${spec.replace(/-/g, "–")}`)
            labelled = book
        }
        if (!passage.verses.length) return { error: "no chapter or verse" }
        if (passage.verses.length > MAX_VERSES) return { error: `${passage.verses.length} verses (typo?)` }
        passage.ref = labels.join("; ")
        return passage
    }

    /** "3", "3-4", "3:4", "3:4-6", "3:4,7", "3:31-4:2" */
    private verses(book: string, spec: string): BiblePassage["verses"] | { error: string } {
        const chapters = this.bible.verses.get(book)!
        const out: BiblePassage["verses"] = []
        const add = (c: number, from: number, to: number) => {
            const chapter = chapters.get(c)
            if (!chapter) return `no chapter ${c}`
            const last = Math.max(...chapter.keys())
            if (from > last) return `chapter ${c} has ${last} verses`
            for (let v = from; v <= Math.min(to, last); v++) {
                const text = chapter.get(v)
                if (text !== undefined) out.push({ book, n: `${c}:${v}`, text })
            }
            return undefined
        }
        // no colon: "3" or "3-4" are whole chapters
        if (!spec.includes(":")) {
            const [a, b = a] = spec.split("-").map(Number)
            if (!a || !b || b < a) return { error: "cannot read the chapters" }
            for (let c = a; c <= b; c++) {
                const e = add(c, 1, Infinity)
                if (e) return { error: e }
            }
            return out
        }
        const colon = spec.indexOf(":")
        const chapter = Number(spec.slice(0, colon))
        for (const item of spec
            .slice(colon + 1)
            .split(/[,.]/)
            .filter(Boolean)) {
            // "31-4:2" runs into the next chapter
            const cross = /^(\d+)-(\d+):(\d+)$/.exec(item)
            if (cross) {
                const [, from, c2, to] = cross.map(Number) as [number, number, number, number]
                if (c2 <= chapter) return { error: `cannot read "${item}"` }
                for (let c = chapter; c <= c2; c++) {
                    const e = add(c, c === chapter ? from : 1, c === c2 ? to : Infinity)
                    if (e) return { error: e }
                }
                continue
            }
            const range = /^(\d+)(?:-(\d+))?$/.exec(item)
            if (!range) return { error: `cannot read "${item}"` }
            const from = Number(range[1])
            const to = range[2] ? Number(range[2]) : from
            if (to < from) return { error: `cannot read "${item}"` }
            const e = add(chapter, from, to)
            if (e) return { error: e }
        }
        return out
    }
}

/** true for <ref type="biblical"> (also "bible", and with further types) */
export const isBibleRef = (n: Exclude<TeiNode, string>) =>
    n.t === "ref" && /(^|\s)(biblical|bible)(\s|$)/.test(n.a?.type ?? "")

/** true if a tree holds a Bible reference */
export const hasBibleRefs = (nodes: TeiNode[] | undefined): boolean =>
    !!nodes?.some((n) => typeof n !== "string" && (isBibleRef(n) || hasBibleRefs(n.c)))

/**
 * Finds the Bible references in a tree and stores their verses on them (node.b).
 * The reference is @cRef, else the element's text. Returns the number of references found.
 */
export function markBibleRefs(
    nodes: TeiNode[] | undefined,
    lookup: BibleLookup | undefined,
    issue: (message: string) => void,
): number {
    let count = 0
    const textOf = (ns: TeiNode[]): string =>
        ns.map((n) => (typeof n === "string" ? n : n.c ? textOf(n.c) : "")).join("")
    const walk = (ns: TeiNode[]) => {
        for (const n of ns) {
            if (typeof n === "string") continue
            if (isBibleRef(n)) {
                count++
                const ref = n.a?.cRef?.trim() || textOf(n.c ?? []).trim()
                if (!n.a?.cRef?.trim()) issue(`<ref type="${n.a?.type}"> has no @cRef, used its text "${ref}"`)
                if (!lookup) continue
                const passage = lookup.resolve(ref)
                if ("error" in passage) issue(`Bible reference "${ref}": ${passage.error}`)
                else n.b = passage
            }
            if (n.c) walk(n.c)
        }
    }
    if (nodes) walk(nodes)
    return count
}
