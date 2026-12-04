// Data model shared between the build script (scripts/build-data) and the Nuxt app.
// See docs/datenmodell.md for the rationale.

export type Id = string // xml:id from the index files, e.g. "hugo1"
export type CharterId = string // "{collection}-{file name}", e.g. "fulda-001"

export interface DateSpec {
    when?: string
    from?: string
    to?: string
}

/** Compact TEI tree. Strings are text nodes. */
export type TeiNode =
    | string
    | {
          t: string // local element name: div, ab, head, rs, lb, pb, add, del, …
          a?: Record<string, string> // attributes; ref/facs/corresp are normalised (no '#')
          c?: TeiNode[]
          /** Bible reference (<ref type="biblical" cRef>): the verses, looked up by the build */
          b?: BiblePassage
          /** reference to another charter (<ref type="charter" target="012.xml">), resolved by the build */
          l?: CharterRef
      }

/** The charter a <ref type="charter"> points to, with what its link shows on hover */
export interface CharterRef {
    id: CharterId
    title: string
    date: DateSpec
}

/** Verses of a Bible reference, e.g. "Romans 3:4–6" */
export interface BiblePassage {
    /** the reference with the full book name */
    ref: string
    /** the Bible version, from the first line of bible.txt (e.g. "KJV") */
    version: string
    /** n = "chapter:verse"; a reference may list verses of several books */
    verses: { book: string; n: string; text: string }[]
}

export interface PageRef {
    id: string // surface xml:id, e.g. "f-2v"
    label: string // "2v"
    /** plain image: path below /images/ (set by the build) or a full URL; "" if none */
    image: string
    /** IIIF Image API service: URL of its info.json */
    iiif?: string
    /** IIIF Presentation manifest (facsimile/@sameAs) the page was looked up in */
    manifest?: string
    /** canvas of that manifest (surface/@sameAs, or found by label) */
    canvas?: string
    /** manuscript pages without transcription in this charter, before this page (page labels, in order) */
    gapBefore?: string[]
}

/** A charter on a facsimile page (for the page list of a whole manuscript). */
export interface FacsimileCharter {
    id: CharterId
    collection: string
    number: string
    title: string
}

/** One page of a whole manuscript (all canvases of a IIIF manifest). */
export interface FacsimilePage {
    /** page key, used in ?page=: the charter's pb/@n where a charter has the page, else the canvas label */
    label: string
    iiif?: string
    image?: string
    /** small preview image URL */
    thumb?: string
    /** charters (partly) on this page */
    charters: FacsimileCharter[]
    /** never half of a double page (IIIF "non-paged", or a canvas that already shows both facing pages) */
    single?: boolean
}

/** public/data/facsimiles/<key>.json, fetched by the viewer in the browser */
export interface Facsimile {
    /** the manifest says the book is meant to be shown as double pages (IIIF behavior "paged") */
    paged?: boolean
    pages: FacsimilePage[]
}

export type EntityKind = "person" | "place" | "org" | "unresolved"

export interface Mention {
    ref: Id
    kind: EntityKind
    role?: string
    section?: string // ab/@type or "head"
}

export interface Action {
    types: string[] // e.g. ["land", "unrestrictedUse"]
    section?: string
    text: string
}

export interface Charter {
    id: CharterId
    collection: string
    bookId: string
    number: string
    altNumber?: string
    title: string
    /** key of the whole manuscript's page list (public/data/facsimiles/<key>.json), when it comes from a IIIF manifest */
    facsimile?: string
    /** manuscript pages without transcription after the charter's last page (page labels, in order) */
    gapAfter?: string[]
    date: DateSpec
    locus: { from?: string; to?: string }
    language?: string
    summary?: TeiNode[]
    /** msDesc/physDesc */
    physDesc: {
        hand?: string
        script?: TeiNode[]
        decoration?: { type?: string; note: TeiNode[] }[]
        additions?: TeiNode[]
    }
    /** msDesc/msIdentifier: the manuscript (book) the charter is copied in */
    manuscript: {
        country?: string
        settlement?: string
        repository?: string
        idno?: string
        name?: string
        altIdno?: string
    }
    /** titleStmt / publicationStmt: who made the edition and who funded it */
    edition: {
        publication?: TeiNode[]
        resp: { resp?: string; name?: string; key?: string }[]
        funder?: { name: string; ref?: string }
    }
    pages: PageRef[]
    body: TeiNode[]
    notes: Record<string, TeiNode[]>
    mentions: Mention[]
    actions: Action[]
    /** number of Bible references (<ref type="biblical">) in the text and notes */
    bibleRefs?: number
    /** number of references to other charters (<ref type="charter">) in the text and notes */
    charterRefs?: number
    /** charters whose text refers to this one */
    referencedBy?: CharterRef[]
    plainText: string
}

export interface CatalogEntry {
    id: CharterId
    title: string
    number: string
    collection: string
    bookId: string
    date: DateSpec
    persons: Id[]
    places: Id[]
    orgs: Id[]
    actionTypes: string[]
    issuers: Id[]
}

export interface CharterLink {
    id: CharterId
    roles: string[]
}

export interface Person {
    id: Id
    name: string
    altNames: string[]
    roleName?: string
    sex?: string
    socecStatus?: string
    affiliations: { type: string; ref?: Id; label: string }[]
    note?: TeiNode[]
    charters: CharterLink[]
}

export interface Place {
    id: Id
    names: { lang?: string; name: string }[]
    types: string[]
    coords?: [number, number] // [lon, lat] (GeoJSON order)
    cert?: string
    note?: TeiNode[]
    charters: CharterLink[]
}

export interface Org {
    id: Id
    names: { lang?: string; name: string }[]
    type?: string
    charters: CharterLink[]
}

export interface Relation {
    name: string
    category?: string
    active?: Id[]
    passive?: Id[]
    mutual?: Id[]
}

/** network.json: persons only. */
export interface PersonNetwork {
    /** co-occurrence: [person, person, number of shared charters] */
    edges: [Id, Id, number][]
    /** explicit relations: [a, b, name, directed (1 = a is active, b passive) or mutual (0)] */
    relations: [Id, Id, string, 0 | 1][]
}

export interface Book {
    id: string
    idno: string
    name?: string
    repository?: string
    settlement?: string
    country?: string
    charters: CharterId[]
}

export interface BuildIssue {
    level: "error" | "warning"
    file: string
    message: string
}
