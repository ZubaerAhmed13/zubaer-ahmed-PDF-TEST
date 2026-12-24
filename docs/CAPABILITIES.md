# Current capability and evidence matrix

Current release: 2.0.0, 29 tool IDs; the original 28 stable IDs are retained. Test links identify coverage; passing results must be checked at the exact release SHA. Catalog preservation is not implied by a structural/lossless label.

| Tool / ID | Coverage | Important boundary |
|---|---|---|
| Edit PDF (`edit-pdf`) | [R2 exports and independent reopen](../tests/r2Editing.test.ts), [browser journeys](../e2e/r2-editing-reading.spec.ts) | Added content only; Latin/Greek/Cyrillic tested; native Text sticky notes and single-region editable Highlight annotations; unsupported highlights stay unchanged; crop hides content. [A1.1 evidence and limits](A1_1_RELEASE.md). |
| View PDF (`preview`) | [Controls](../e2e/preview-controls.spec.ts), [R2 reader](../e2e/r2-editing-reading.spec.ts) | Selectable-text search; OCR needed for scans. Continuous mode uses a three-page group. |
| Merge PDF (`merge`) | [Browser coverage](../e2e/app.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Split PDF (`split`) | [Browser coverage](../e2e/release.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Remove pages (`remove-pages`) | [Browser coverage](../e2e/release.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Extract pages (`extract-pages`) | [Browser coverage](../e2e/release.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Organize pages (`organize`) | [Browser coverage](../e2e/organize-workspace.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Rotate pages (`rotate`) | [Browser coverage](../e2e/release.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Redact PDF (`redact-secure`) | [Browser coverage](../e2e/v2-redaction.spec.ts), [unit](../tests/redaction.test.ts) | Removes marked text, pictures and drawings; the rest stays text. No fixed page limit in this method. Marks by dragging, by word or by pattern (email, telephone, bank account, card, date). The result is read again after redaction; a page that cannot be cleaned safely becomes a picture, and the app says so. Second method: all pages as pictures (100 pages/150 MB). Review the output. |
| Repair PDF (`repair-pdf`) | [Browser coverage](../e2e/professional-redaction-repair.spec.ts) | Supported structural corruption only; all pages post-checked, missing content not reconstructed. |
| Crop PDF (`crop`) | [Browser coverage](../e2e/essential-utilities.spec.ts) | CropBox hides content, not redaction. |
| Annotate PDF (`annotate`) | [Browser coverage](../e2e/v2-comments.spec.ts) | Standard PDF annotations with replies and status. Existing notes can be edited and answered. |
| Visual signature (`sign-visual`) | [Browser coverage](../e2e/essential-utilities.spec.ts) | Visible mark only, no certificate signature. |
| Edit document properties (`metadata-edit`) | [Browser coverage](../e2e/essential-utilities.spec.ts) | Standard Info fields only, not hidden-data sanitisation. |
| OCR scanned PDF (`ocr`) | [Browser coverage](../e2e/v2-ocr.spec.ts) | 38 languages, two at a time, up to 1,000 pages/150 MB. Hidden text layer over the unchanged scan. Clean print in our tests: 0 to 2.4 % wrong characters; handwriting is not supported. Review required. |
| Compare PDFs (`compare`) | [Browser coverage](../e2e/v2-text-compare.spec.ts), [unit](../tests/phase3OcrAndComparison.test.ts) | Up to 500 pages/document. Added, deleted, changed and moved pages; word changes marked on both pages; reports and a copy of the new version with comments. Very small visual changes can be missed. |
| Search & extract text (`text-search`) | [Browser coverage](../e2e/essential-utilities.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Add page numbers (`page-numbers`) | [Browser coverage](../e2e/release.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Add watermark (`watermark`) | [Browser coverage](../e2e/image-watermark.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Create PDF from pictures (`images-to-pdf`) | [Browser coverage](../e2e/v2-images-to-pdf.spec.ts), [formats](../e2e/v2-pictures.spec.ts) | JPG, PNG, WebP, HEIC, TIFF (all pages), GIF, BMP, and AVIF where the browser supports it. Finds a sheet of paper in a photo and straightens it; corners can be corrected by hand. |
| PDF to images (`pdf-to-images`) | [Browser coverage](../e2e/color-fidelity.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Extract images (`extract-images`) | [Browser coverage](../e2e/extract-images.spec.ts) | Decoded rasters, not original compressed-byte extraction. |
| PDF forms (`forms`) | [Filling](../e2e/v2-forms.spec.ts), [new fields](../e2e/v2-form-builder.spec.ts) | Fills supported AcroForm fields. Finds lines, boxes and table cells and suggests fields; text, checkbox, radio, dropdown, list, date and signature fields (300 per run). XFA unsupported; flatten removes fields. |
| Protect PDF (`protect-pdf`) | [Browser coverage](../e2e/encryption.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Unlock PDF (`unlock-pdf`) | [Browser coverage](../e2e/encryption.spec.ts) | Structural/catalog limits: see [preservation baseline](R0_PRESERVATION_MATRIX.md). |
| Document information (`metadata`) | [Unit](../tests/metadata-resilience.test.ts) | Title, author, dates, programs, version, page sizes and fonts. Encrypted files must be unlocked first. |
| Optimize PDF (`compress`) | [Browser coverage](../e2e/professional-compression.spec.ts) | Selective eligible RGB JPEGs; complex colour/mask cases skipped. |
| Workflow builder (`workflow`) | [Browser coverage](../e2e/workflow-builder.spec.ts) | 1–8 steps, 20 files, 50 MiB/file, 150 MiB total; presets local. |
| Batch process PDFs (`batch`) | [Browser coverage](../e2e/batch-workspace.spec.ts) | Sequential queue; quality follows selected operation. |

All workspaces also pass through [registry loading/error checks](../e2e/r0-baseline.spec.ts). Existing-text replacement, certificate signing and PDF/UA are not advertised as implemented. Word, Excel and PowerPoint to PDF, with PDF/A-2b, is covered by [its own tests](../e2e/v2-office-pdf.spec.ts). [R0 release record](R0_RELEASE.md).

## Offline and mobile readiness

[Offline setup and system export](R3_RELEASE.md) enumerate the certified automated journey and pending physical-device/assistive-technology checks. Readiness checks actual cache entries; prepare OCR languages explicitly before disconnecting. Cache availability is not document backup or universal device certification. Downloads always remain available; system file sharing appears only where supported.

## R5 preservation, safety and budgets

All PDF workspaces show export consequences and a cancellable local structural inventory, including signature/certification, actions, attachment and link flags. No signature validation or malware-scanning claim. Raster redaction adds requested DPI, effective canvas sizing, individual area review and an exact-size draft before download. Shared worker/input/loading/canvas budgets and bounded thumbnails apply as documented in [R5_RELEASE.md](R5_RELEASE.md). Reproducible CI ZIPs include content checksums and a pinned vendor/dependency provenance report; root application license choice remains with the owner.

## R6 recipes and output review

Versioned local recipe import/export, sequential page-aware preflight, keep-selected-pages and ranged watermark steps, configurable names, original-source selected retries and retained successes. Common export panels expose exact size/format, rename, source-bound comparison, preview and one-time adoption into the shared session. Encrypted results remain download-only; redaction clears prior session history. See [R6_RELEASE.md](R6_RELEASE.md) for budgets, review coverage and the conditional OCR/navigation-editing boundaries.

## R7 discovery, support and release identity

Homepage examples and task search open the existing tools. Help & capabilities uses the same registry and preservation policies, with explicit unsupported features. Workspace discovery follows the existing session leave guards; dismissal retains the current tool. English product content lives in `src/content/en.ts`; no unreviewed translations are included.

Diagnostics exports only validated version/build and selected boolean browser features. It never captures documents, filenames, text, settings, account details, URLs, user agent or logs. A readonly preview, field-group redaction and explicit review precede a local JSON download; panel disposal revokes its object URL. Local preference/recovery controls are scoped separately and do not delete cloud records or recipes. Recovery clearing is unavailable while a workspace is open.

[R7 browser coverage](../e2e/r7-product-finish.spec.ts), [update recovery drill](../e2e/update-recovery.spec.ts), [release scope](R7_RELEASE.md) and [predeclared acceptance protocol](R7_ACCEPTANCE.md). No complete physical-device, manual accessibility, authenticated cloud or 30-attempt human usability certification is claimed.

## A1.1 native region highlights

Edit PDF adds actual Highlight annotation objects with comments, opacity and explicit appearance streams. Original page content is not repainted or rasterised by this path. Only single rectangular regions in the visible CropBox with supported RGB color, opacity, flags and no reply thread/layer are admitted. Multi-region, skewed/crossed, shared-reference, locked, hidden, layered, threaded and malformed highlights stay unchanged and are counted in the editor notice. Editing replaces the supported mark's appearance while retaining its author and popup reference. The disposable canvas copy omits admitted marks and popups; the overlay represents current geometry, so moving/deleting a mark cannot leave its old paint in the canvas.

[Unit/independent output checks](../tests/a1Highlights.test.ts), [three-browser and production journeys](../e2e/a1-native-highlights.spec.ts), [engine feasibility decision](A1_FEASIBILITY.md). Existing-text editing and structure-preserving redaction remain deferred. Highlights are review marks, never redaction. Edit PDF refuses custom page scales (`/UserUnit` other than 1) before editing/export. Prior human/device/cloud acceptance gaps remain open.

## U1 page journey

All 29 tools use dedicated upload/workspace pages and separate transient result pages. [Journey coverage](../e2e/page-journey.spec.ts) verifies direct links, guarded Back, retained edits, multi-output names/bytes, expired links and phone accessibility. [Release scope and acceptance](U1_RELEASE.md).


## Pages about the tools

`scripts/build-tool-pages.mjs` writes a page with its own address for every tool (`tools/<name>/`), the overview, `sitemap.xml` and `robots.txt`. The texts are in `scripts/tool-pages/content.mjs`. Update them together with the tool: [unit](../tests/toolPages.test.ts), [browser](../e2e/v2-tool-pages.spec.ts). The pictures and films in `public/guides` show the real app with invented documents and are made by `scripts/record-guides.mjs`. Never add ratings that people have not given.
