# Monastic Economies

Static website for the Fulda and Farfa charters: facsimiles, transcriptions,
persons, places and legal actions, built from the project's TEI XML.

**Status: prototype.** Uses pseudonymized sample data and a _generated placeholder
index_ until the real index file (`fulda-indices.xml`) is available.

## Stack

- **Build step** (`shared/build-data`, TypeScript + `@xmldom/xmldom`; Node entry `scripts/build-data`): TEI XML → JSON in `public/data`
- **Nuxt 4**, fully prerendered with `nuxt generate`, deployable to any static host (Apache config in `public/.htaccess`)
- Text search: plain substring scan (`shared/search.ts`), planned: **MapLibre** (map), **sigma.js** (person network)

## Getting started

```bash
npm install
npm run dev:sample        # sample data from ./fixtures, then nuxt dev
npm run dev               # your working data from ./data, then nuxt dev
npm run generate          # static site from ./data into .output/public
npm run generate:sample   # same with the sample data
npm run preview           # serves .output/public
```

## Desktop app

The same site as a desktop app (Tauri 2, `src-tauri/`), for use without a web server. It needs
internet access for map tiles and IIIF images. The data is not built in: on first start the app asks
for the data folder (the layout below), runs the data build on it inside the app and keeps the
result, including the facsimile images, in its own data folder. "Data" in the menu shows the
build report and imports again (same folder or another one).

Installers for Windows (`.exe`, `.msi`) and macOS (`.dmg`, Apple silicon and Intel) are built by
GitHub Actions (`.github/workflows/desktop.yml`, run it from the Actions tab or push to `main`); they
are attached to the run as artifacts. They are **unsigned**: Windows SmartScreen asks once ("More info" →
"Run anyway"); on macOS open the app with right-click → Open, or run
`xattr -dr com.apple.quarantine "/Applications/Monastic Economies.app"` if it says the app is damaged.

Local builds need Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/):

```bash
npm run desktop:dev       # app window with nuxt dev
npm run desktop:build     # installer for this OS in src-tauri/target/release/bundle
```

How it works: Nuxt is built as a single-page app (`ssr: false`, set when the Tauri CLI runs Nuxt, or
with `DESKTOP=1`). `app/desktop/` holds the import page; the build in `shared/build-data` runs in the
webview, reading the folder through Rust commands (`src-tauri/src/lib.rs`), which save the output and
serve it to the page under the `site` protocol (`app/utils/site.ts`).

## Data

Two data folders with the same layout:

| folder      | content                                                      | in git           |
| ----------- | ------------------------------------------------------------ | ---------------- |
| `data/`     | the real working data                                        | **no** (ignored) |
| `fixtures/` | small pseudonymized sample set for development, tests and CI | yes              |

```
<folder>/xml/<collection>/*.xml   charters; the folder name is the collection ("fulda", "farfa")
<folder>/indices/*.xml            index files (persons, places, orgs, relations); IDs are global
```

Index files are also picked up automatically where the charters link to them
(`xi:include/@href`, `text/@xml:base`, e.g. `../fulda-indices.xml` from
`xml/fulda/001.xml` resolves to `xml/fulda-indices.xml`). The build prints which
index files it used.

The build scripts use `./data` by default; `--data <dir>` picks another folder
(`npm run data -- --data fixtures`, or `npm run data:sample`). When the data
shows a structure the fixtures don't cover yet, add a pseudonymized example to
`fixtures/` (see the pseudonymize tool) so the case stays tested.

Schema files are in `schema/`.

`npm run data` writes to `public/data/`:

| file                                       | content                                         |
| ------------------------------------------ | ----------------------------------------------- |
| `charters/{collection}-{file}.json`        | full charter incl. transcript tree              |
| `catalog.json`                             | light list for filtering                        |
| `persons.json`, `places.json`, `orgs.json` | entities with back references to charters       |
| `relations.json`                           | explicit relations + co-occurrence edges        |
| `books.json`                               | books (derived from `msDesc/msIdentifier/idno`) |
| `places.geojson`                           | places with coordinates                         |
| `search.json`                              | title, text and names per charter, for search   |

The build reports data problems in `./build-report.json` (git-ignored, not deployed;
the full path is printed at the end of the build) and only fails on XML that cannot be parsed.
See `docs/datenmodell.md` for the data model.

`npm run data:placeholder-index -- --data fixtures` regenerates `fixtures/indices/placeholder-indices.xml`
from the references in the charters. **Delete that file once the real index is added.**

## Structure

- `app/components/*View.vue`: self-contained views that load their data by id.
  They are rendered by the routes today and are meant to become layers of the
  planned page stack (`?stack=persons:hugo1,places:alsace`).
- `app/components/TeiNodes.ts`: recursive renderer for the transcript tree.
- All UI state that matters lives in the URL (filters, line-break mode, preview).
