# DocFlow Professional

A local-first PDF workspace with 29 tools, built with TypeScript/Vite. PDF processing stays in the browser. Optional Supabase accounts synchronise favourite/recent tool IDs only.

Production: https://docflow-pdf-tools.vercel.app/ (Vercel, every change on `main` is published there; settings in `vercel.json`)

Second copy: https://zubaerahmed13.github.io/zubaer-ahmed-PDF-TEST/ (GitHub Pages). Both name the Vercel address as the main one for search engines.

## Current release

**DocFlow 2.0 (v2.0.0)** rebuilds the interface around one document workspace. All 30 tools work in it. It can replace or remove supported PDF text and images, with shared undo and a preview of the saved PDF, and it can add new fillable text fields, checkboxes and dropdowns. The processing server is optional and stays off for users; Office files are converted on the device. See [delivery progress](docs/DELIVERY_PROGRESS.md), [native editing acceptance](docs/NATIVE_CONTENT_ACCEPTANCE.md) and [form acceptance](docs/FORMS_V2_ACCEPTANCE.md).

## Previous release: U1

**U1 / v0.11.0** introduces dedicated tool and result pages across all 29 tools. Choose a tool, select a file, edit or configure it, then review and download the actual output on a separate page. Return to editing keeps the mounted workspace. See the [release record](docs/U1_RELEASE.md).

- Compact discovery with early phone search, desktop tool grids and accessible settings/help menus.
- Direct tool URLs, guarded Back/Forward navigation, phone file/options panels and a bounded preview.
- Exact-byte downloads with safe filenames, sharing where supported and honest expired-result recovery.
- Existing editing, highlights, sessions, OCR, workflows and PDF engine limits remain. This release adds no document-upload backend; backend processing is permitted for a future benchmarked capability increment.

Earlier releases: [A1.1 native highlights](docs/A1_1_RELEASE.md), [R7 product finish](docs/R7_RELEASE.md), [R6 repeat work and exports](docs/R6_RELEASE.md), [R5 preservation/safety](docs/R5_RELEASE.md), [R4 OCR/photos/comparison](docs/R4_RELEASE.md), [R3 mobile/offline](docs/R3_RELEASE.md), [R2 editing/reader/forms](docs/R2_RELEASE.md), [R1 document session](docs/R1_RELEASE.md), [R0 baseline](docs/R0_RELEASE.md).

## Tools
- View, merge, split, remove/extract/organise/rotate and crop pages.
- Reading with search, bookmarks, links, comments list, text selection, night mode and printing.
- Comments saved as standard PDF annotations (highlight, underline, strike out, drawing, lines, shapes, notes, stamps) with replies and status, and Fill & Sign with marks, date and drawn, typed or photographed signatures.
- Numbering with position and Bates numbers, text/image watermarks, password protection with permissions.
- On a computer, the layout follows current desktop PDF programs: document tabs that keep unsaved changes, a tool panel on the left, a small toolbar on the page, side panels with comments, bookmarks and pages, a menu, and keyboard shortcuts.
- Create PDF from photos, images, and Word, Excel, PowerPoint and OpenDocument files, converted on the device by LibreOffice (WebAssembly); the other PDF tools open these files directly too.
- Export PDF as Word, Excel, PowerPoint, images or text; decoded embedded-image extraction.
- Supported visual AcroForm editing and flattening.
- Selectable-text search/export, OCR in 38 languages, comparison with the changes marked on the pages and as comments in a copy.
- Pictures as input: JPG, PNG, WebP, HEIC, TIFF, GIF and BMP. A photographed sheet of paper is found and straightened.
- Form fields are found automatically; new text, checkbox, radio, dropdown, list, date and signature fields.
- A page with steps, a short film or picture, and questions for every tool under `tools/`, with a sitemap for search engines.
- Document properties, local AES-256 protection/unlocking, selective JPEG optimisation.
- Bounded batches, local multi-step workflows, redaction that keeps the remaining text, and structural repair.

[Capability/evidence matrix](docs/CAPABILITIES.md) · [Preservation baseline](docs/R0_PRESERVATION_MATRIX.md)

## Boundaries
Visual signatures are not certificate signatures. The v2 source editor changes whole paragraphs: lines rearrange themselves, content below can move down on the same page, and missing letters use a matching font (Arial, Times, Courier or Calibri look-alikes). Text does not flow onto the next page, and complex scripts, transparent text and text with a separate spoken version stay guarded. Images with source transparency or blend effects are guarded. Crop hides content; basic properties editing is not hidden-data sanitisation. Redaction rasterises all pages and removes source text/vectors/forms/tags/signatures. OCR processes selected ranges in chunks of up to 30 pages with English/German models and approximate Unicode placement. Comparison uses heuristic page matching and downscaled visuals, bounded to the first 50 pages per document; uncertain matches require review.

Page-copy operations do not guarantee bookmarks, attachments, labels or editable forms. Whole-file buffers are required; no arbitrary multi-gigabyte, print-proof colour or PDF/UA claim. Offline availability depends on cached assets and browser support. Real Safari/iOS offline acceptance is separate.

## Development
```bash
npm ci
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

The release pipeline builds only dist, runs quality and Chromium/Firefox/WebKit, deploys to Pages and verifies representative real exports against the deployed URL.

[Architecture](ARCHITECTURE.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Testing](TESTING.md) · [Release gates](RELEASE_CHECKLIST.md) · [Cloud preferences](docs/SUPABASE_CLOUD_SYNC.md)

The September completion/parity documents are historical migration records. The locally vendored qpdf 12.3.2 runtime has licence/integrity provenance in src/vendor/qpdf. Structural paths do not intentionally rasterise source pages; optimisation/raster exports disclose their representation changes.

## R5 preservation and safety

Version 0.7.0 adds local document/signature/action inspection, per-tool export consequences, redaction resolution and exact-size preview, bounded rendering/workers and reproducible release artifacts. See [R5 evidence and limits](docs/R5_RELEASE.md) and [application licensing status](LICENSE_STATUS.md). All 29 tools and prior offline/local-processing boundaries remain.

## R6 repeat jobs and exports

Version 0.8.0 adds portable local workflow recipes, page-aware preflight, selected retries using executed settings, naming patterns and common export review. Preview, compare or continue with an exact result in the shared document session. [R6 behavior and verification boundaries](docs/R6_RELEASE.md).
