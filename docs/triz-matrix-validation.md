# TRIZ source transcription audit

**Status: complete parameter catalog and 1,521-cell numeric matrix implemented;
unresolved ambiguities = 0.**

The complete PDF was geometrically extracted and visually reviewed. The sole
numeric ambiguity, (19,1), was subsequently resolved by the user's explicit
external-verification instruction: the printed `3` / `1` line wrap represents
`31`. The published sequence is `[12,18,28,31]`. All other coordinates retain the
PDF-only transcription from the original review. The raw ledger remains unchanged.

Validation combines the complete source review, reproducible geometric and glyph
checks, all-cell comparisons, and focused unit tests. Structural tests alone are
not the basis for claiming that the dataset matches the source.

## Source and scope

- Primary source: [Contradiction_Matrix.pdf](./Contradiction_Matrix.pdf), page 1;
  sole source for every parameter and all cells except the numeric interpretation
  of (19,1), documented explicitly below.
- SHA-256: `bb449a4e80ce290eced450e3ce6c19f486f9c7859a4f080e49a8a2642975c1d5`.
- File size: 137,500 bytes; one 842 × 595 pt landscape page.
- Review date: 2026-09-26.
- Tools: Poppler `pdftotext`, `pdftocairo`, and `pdftoppm` 25.12.0; Python standard library.
- Only (19,1) required external verification, supplied by the user. No external
  TRIZ source or other implementation was used to modify any other cell. No
  semantic mappings, aliases, interpretations, or principle descriptions added.
- No engine, facilitator, tension, prompt, action-plan, UI, API, or database changes.

Rows are **Improving Feature (THEN)**. Columns are **Worsening Feature (BUT)**.
Both axis arrows and the numbered row and column headers were visually checked.
All coordinates below use `(improving ID, worsening ID)`, with IDs starting at 1.

## Counts and certification boundary

| Item | Source count | Notes |
|---|---:|---|
| Engineering parameters | 39 | All numbered row labels reviewed; implemented |
| Rows | 39 | Explicit source rows |
| Columns per row | 39 | Explicit source columns |
| Coordinates | 1,521 | Entire grid inspected; raw text retained below |
| Cells containing principle recommendations | 1,248 | Includes resolved (19,1): `[12,18,28,31]` |
| Genuinely blank cells | 234 | Verified against rendered source; not diagonal markers |
| Cells containing `+` | 39 | Exactly (1,1) through (39,39); no off-diagonal plus signs |
| Coordinates with resolved numeric/blank/marker transcription | 1,521 | 1,248 numbered cells + 234 blanks + 39 plus cells |
| Unresolved coordinates | 0 | (19,1) resolved by the authorized exception |
| Published runtime matrix coordinates | 1,521 | 39 explicit rows × 39 explicit cells |

## Implemented and approved data contracts

`src/lib/triz/trizEngineeringParameters.js` exports `TRIZ_ENGINEERING_PARAMETERS`:
an ordered, frozen array of 39 individually frozen objects, each containing only
`{ id, name }`. Names preserve the numbered PDF row labels, including `Force
(Intensity)`, `Stability of the object's composition`, and `Illumination Intensity`.
Row-label capitalization is canonical; the column label for parameter 18 uses
lowercase `intensity`. Layout line breaks are not part of parameter names.

`getTrizParameter(id)` returns the corresponding source object. Noninteger,
non-number, and out-of-range inputs throw `RangeError`, without coercion.

`src/lib/triz/trizContradictionMatrix.js` exports `TRIZ_CONTRADICTION_MATRIX`,
a nested object with explicit numeric ID keys 1–39 on both axes. Its cell shape is:

```js
matrix[improvingParameterId][worseningParameterId] = {
  principles: [15, 8, 29, 34],
  sourceMarker: null,
}
// Printed diagonal plus: { principles: [], sourceMarker: '+' }
// Genuinely blank:       { principles: [], sourceMarker: null }
```

Every coordinate has that same two-field shape. The matrix, rows, cells, and
principle arrays are frozen. Principle order and repetitions are retained.
`getTrizPrinciplesForContradiction(improvingParameterId, worseningParameterId)`
returns only the principle array; `getTrizContradictionCell` takes the same
arguments and returns the complete cell. Both reject either invalid coordinate ID
with `RangeError`, using the parameter catalog's validation without coercion.
The lookups return static data only and make no LLM, network, or database calls.

## Extraction and complete review

1. Extract positioned words with `pdftotext -bbox-layout`, not flattened text.
2. Independently inspect the PDF's rendered vector grid via `pdftocairo -svg`.
   The 40 vertical rule centers are `x = 118.68 + 14.64 * k` pt; the 40 horizontal
   rule centers are `y = 157.80 + 8.40 * k` pt, for `k = 0..39`. Coordinates use
   the page's upper-left origin. All 80 measured rule centers agree within 0.01 pt.
3. Assign words by bounding-box centers to the enclosing grid rectangle. Assert
   that each entire word box lies inside that same rectangle. All 4,233 matrix
   words pass; none crosses a row or column boundary. Headers, row labels, and the
   40-principle sidebar are outside this region and excluded.
4. Read each cell top-to-bottom, then left-to-right. Preserve line breaks in the
   raw ledger. Flag non-comma line endings, malformed separators, trailing commas,
   repeated IDs, and out-of-range tokens before any numeric certification.
5. Cross-check the word extraction against all 13,473 individually positioned
   SVG glyphs, including spaces and commas. Digit glyphs were identified using
   visually inspected source cells (1,1), (1,3), (1,5), (1,10), and (1,11).
   All 1,521 cell texts agree, retaining line breaks and ignoring horizontal
   whitespace differences from word segmentation. These two representations use
   the same Poppler library; agreement alone is not an independent visual review.
6. Render 16 source tiles at 600 dpi and visually compare every cell with its
   extracted text. Rows and columns are partitioned into 1–10, 11–20, 21–30,
   and 31–39. The coverage table below records all tiles, not just test fixtures.
   Check all digits and their order, blank locations, and diagonal plus marks.
7. Re-render all seven flagged coordinates at 1,440 dpi. Record the exact visible
   text and decisions below. Source inspection confirmed (19,1)'s characters and
   location but could not resolve their grouping; the subsequent user-supplied
   external verification resolves only that cell.
8. Visually check all 39 numbered parameter row labels against the extracted
   parameter catalog. Preserve source spelling, punctuation, and capitalization.
9. Publish all 1,521 numeric cells from the reviewed ledger, applying the explicit
   (19,1) resolution only. Compare every published cell and both lookup results
   against the source ledger plus that one exception. Re-run the geometric audit
   directly from the checksum-verified PDF, including comparison of the published
   matrix and parameter catalog. No other extraction decisions have changed.

| Improving rows | Worsening 1–10 | Worsening 11–20 | Worsening 21–30 | Worsening 31–39 |
|---|---|---|---|---|
| 1–10 | 100 reviewed | 100 reviewed | 100 reviewed | 90 reviewed |
| 11–20 | 100 reviewed; (19,1) resolved externally | 100 reviewed | 100 reviewed | 90 reviewed |
| 21–30 | 100 reviewed | 100 reviewed | 100 reviewed | 90 reviewed |
| 31–39 | 90 reviewed | 90 reviewed | 90 reviewed | 81 reviewed |

No mismatch between the extracted characters and the rendered tiles was found.
The ledger remains a literal transcription of visible characters. The numeric
matrix additionally incorporates the expressly authorized (19,1) resolution; its
interpretation is not claimed to have been established from PDF geometry alone.

## Every flagged cell and its disposition

`↵` denotes the actual printed line break; it is not a separator invented by the parser.

| Improving ID | Worsening ID | Extracted and visually visible text | Disposition |
|---:|---:|---|---|
| 1 | 38 | `26, 35 18,↵19` | Separate visible numeric groups: `[26,35,18,19]`. Missing comma between 35 and 18 recorded; no number changed or supplied. |
| 4 | 24 | `24, 26,` | Only two numbers printed: `[24,26]`. Trailing comma retained in the audit; no additional recommendation inferred. |
| 8 | 25 | `35, 16, 32↵18` | Separate numeric groups: `[35,16,32,18]`. Missing comma before the second line recorded; joining would form 3218, which is outside the source's 1–40 principle domain. |
| 18 | 35 | `15, 1, 1, 19` | `[15,1,1,19]`; retain both occurrences of 1. No deduplication. |
| 19 | 1 | `12,18,28,3↵1` | **RESOLVED: `[12,18,28,31]`.** Sole numeric interpretation requiring external verification; supplied and explicitly authorized by the user. See below. |
| 33 | 10 | `28, 13 35` | Separate visible numeric groups: `[28,13,35]`. Missing comma recorded; no number changed. |
| 34 | 1 | `2, 27 35,↵11` | Separate visible numeric groups: `[2,27,35,11]`. Missing comma recorded; no number changed. |

### Sole external-verification exception: (19,1)

- Improving parameter 19: `Use of energy by moving object`.
- Worsening parameter 1: `Weight of moving object`.
- Raw extracted value, confirmed visually: first line `12,18,28,3`, second line `1`.
- Initial extraction split the digit runs as `[12,18,28,3,1]`; the alternative was
  `[12,18,28,31]`. Both passed range checks. Larger rendering and SVG glyph
  inspection did not disambiguate the grouping, so publication was initially held.
- The user subsequently reported verification against multiple independent
  reproductions of the classic Altshuller matrix and explicitly directed use of
  `[12,18,28,31]`. The user identified `3` / `1` as a layout wrap inside `31`, not
  two separate principles. This is the authority for the numeric resolution.
- External verification was **supplied by the user**, not independently repeated
  by the implementation agent. No external source URLs were supplied; none are
  invented or attributed here.
- This is the **only cell whose numeric interpretation required external
  verification**. No external data was used to alter any other cell. The raw PDF
  text, raw ledger, PDF checksum, principle order, and reverse coordinate remain
  unchanged. This is a coordinate-specific resolution, not a general rule to join
  digits across line breaks.

Published cell:

```js
TRIZ_CONTRADICTION_MATRIX[19][1] = {
  principles: [12, 18, 28, 31],
  sourceMarker: null,
}
```

The declaration above illustrates the frozen cell's contents, not a runtime
mutation. The literal entry in the matrix module and independent test fixtures
both record this exception explicitly. **Unresolved ambiguities: 0.**

## Representative inspected fixtures

These are additional review anchors, not a substitute for the complete tile review.

| Improving | Worsening | Exact principle array | Source marker |
|---:|---:|---|---|
| 1 | 1 | `[]` | `+` |
| 1 | 2 | `[]` | null (blank) |
| 1 | 3 | `[15,8,29,34]` | null |
| 3 | 1 | `[8,15,29,34]` | null |
| 1 | 39 | `[35,3,24,37]` | null |
| 39 | 1 | `[35,26,24,37]` | null |
| 8 | 3 | `[19,14]` | null |
| 3 | 8 | `[]` | null (blank) |
| 18 | 35 | `[15,1,1,19]` | null |
| 19 | 1 | `[12,18,28,31]` | null (user-supplied external verification) |
| 20 | 21 | `[]` | null (blank) |
| 21 | 22 | `[10,35,38]` | null |
| 22 | 21 | `[3,38]` | null |
| 28 | 36 | `[27,35,10,34]` | null |
| 36 | 28 | `[2,26,10,34]` | null |
| 38 | 39 | `[5,12,35,26]` | null |
| 39 | 39 | `[]` | `+` |

These pairs establish order asymmetry, different recommendations, and blank versus
nonblank asymmetry. Neither coordinates nor principle sequences may be sorted or
mirrored. The raw ledger below also preserves every blank and every plus marker.

## Validation commands and results

Focused parameter tests cover the source checksum, exactly 39 parameters, unique
and complete IDs 1–39, all exact source row names, all valid lookups, invalid input
`RangeError`s, and immutability. Run:

```sh
npx vitest run tests/unit/trizEngineeringParameters.test.ts tests/unit/trizContradictionMatrix.test.ts
```

Matrix tests verify all 39 explicit rows, 39 explicit cells per row, 1,521
coordinates, exact uniform cell shape, integer principle IDs 1–40, source markers,
every blank location, counts, preserved duplicates and order, asymmetric pairs,
inspected fixtures, invalid IDs on either axis, and deep immutability. Every
published cell and both lookup outputs are compared with the complete independently
reviewed raw ledger, whose checksum is pinned, plus the sole (19,1) exception.
The reproduction procedure below separately checks the PDF's words, glyphs, grid,
all parameter labels, and every published cell. It requires Poppler only for this
development-time audit; unit tests and runtime lookups have no PDF-tool dependency.

No broad Engine 2 regression tests or runtime integration were introduced.

Recorded final results:

- **157 tests passed**: 26 parameter tests and 131 matrix tests; no skipped tests.
- Fresh execution of the reproduction procedure passed: all 1,521 source cell
  texts, 4,233 positioned words, 13,473 glyphs, and 80 grid rules matched the
  preserved ledger; every published numeric cell and all 39 parameter labels
  matched the PDF plus the sole authorized (19,1) exception.
- Counts: 1,521 coordinates, 1,248 recommendation cells, 234 blank cells,
  39 diagonal plus cells, and **0 unresolved ambiguities**.
- Targeted ESLint, Node syntax checks, and whitespace checks passed.
- SHA-256 comparison confirmed that all 151 pre-existing source/runtime files
  and PDF entries in the task baseline were byte-for-byte unchanged. Import
  search found no application runtime consumer of the new TRIZ modules; their
  only source-code dependency is the matrix's local parameter catalog import.
- No Engine 2 runtime behavior, facilitator, tension logic, prompt, action-plan
  generation, UI, API, or database was changed.


## Complete raw source ledger (audit only)

Each outer-array entry is improving row `index + 1`; each inner entry is worsening
column `index + 1`. There are 39 × 39 strings. An empty string records a visually
blank cell, `"+"` records the printed plus, and `\n` retains a printed line break.
This is forensic source text, **not the approved runtime matrix representation**.
It intentionally leaves `(19,1)` as `"12,18,28,3\n1"` without numeric interpretation.

The ledger preserves the full review so that no extraction or visual decisions
need to be reconstructed from ephemeral tool output. It does not repair missing
commas. Horizontal whitespace reflects PDF word segmentation.

SHA-256 of compact JSON (`json.dumps(ledger, separators=(",", ":"))`):
`7232c30140807b796854c2bfb505d299cc0e024ac8cfb2878cf8ad78b5113e6d`.

<details>
<summary>All 1,521 source cell texts, in improving/worsening order</summary>

<!-- BEGIN TRIZ RAW LEDGER -->
```json
[
  ["+", "", "15, 8,\n29,34", "", "29, 17, 38,\n34", "", "29, 2, 40,\n28", "", "2, 8, 15, 38", "8, 10, 18,\n37", "10, 36, 37,\n40", "10, 14, 35,\n40", "1, 35, 19,\n39", "28, 27, 18,\n40", "5, 34, 31,\n35", "", "6, 29, 4, 38", "19, 1, 32", "35, 12, 34,\n31", "", "12, 36, 18,\n31", "6, 2, 34, 19", "5, 35, 3, 31", "10, 24, 35", "10, 35, 20,\n28", "3, 26, 18,\n31", "1, 3, 11, 27", "28, 27, 35,\n26", "28, 35, 26,\n18", "22, 21, 18,\n27", "22, 35, 31,\n39", "27, 28, 1,\n36", "35, 3, 2, 24", "2, 27, 28,\n11", "29, 5, 15, 8", "26, 30, 36,\n34", "28, 29, 26,\n32", "26, 35 18,\n19", "35, 3, 24,\n37"],
  ["", "+", "", "10, 1, 29,\n35", "", "35, 30, 13,\n2", "", "5, 35, 14, 2", "", "8, 10, 19,\n35", "13, 29, 10,\n18", "13, 10, 29,\n14", "26, 39, 1,\n40", "28, 2, 10,\n27", "", "2, 27, 19, 6", "28, 19, 32,\n22", "19, 32, 35", "", "18, 19, 28,\n1", "15, 19, 18,\n22", "18, 19, 28,\n15", "5, 8, 13, 30", "10, 15, 35", "10, 20, 35,\n26", "19, 6, 18,\n26", "10, 28, 8, 3", "18, 26, 28", "10, 1, 35,\n17", "2, 19, 22,\n37", "35, 22, 1,\n39", "28, 1, 9", "6, 13, 1, 32", "2, 27, 28,\n11", "19, 15, 29", "1, 10, 26,\n39", "25, 28, 17,\n15", "2, 26, 35", "1, 28, 15,\n35"],
  ["8, 15, 29,\n34", "", "+", "", "15, 17, 4", "", "7, 17, 4, 35", "", "13, 4, 8", "17, 10, 4", "1, 8, 35", "1, 8, 10, 29", "1, 8, 15, 34", "8, 35, 29,\n34", "19", "", "10, 15, 19", "32", "8, 35, 24", "", "1, 35", "7, 2, 35, 39", "4, 29, 23,\n10", "1, 24", "15, 2, 29", "29, 35", "10, 14, 29,\n40", "28, 32, 4", "10, 28, 29,\n37", "1, 15, 17,\n24", "17, 15", "1, 29, 17", "15, 29, 35,\n4", "1, 28, 10", "14, 15, 1,\n16", "1, 19, 26,\n24", "35, 1, 26,\n24", "17, 24, 26,\n16", "14, 4, 28,\n29"],
  ["", "35, 28, 40,\n29", "", "+", "", "17, 7, 10,\n40", "", "35, 8, 2,14", "", "28, 10", "1, 14, 35", "13, 14, 15,\n7", "39, 37, 35", "15, 14, 28,\n26", "", "1, 10, 35", "3, 35, 38,\n18", "3, 25", "", "", "12, 8", "6, 28", "10, 28, 24,\n35", "24, 26,", "30, 29, 14", "", "15, 29, 28", "32, 28, 3", "2, 32, 10", "1, 18", "", "15, 17, 27", "2, 25", "3", "1, 35", "1, 26", "26", "", "30, 14, 7,\n26"],
  ["2, 17, 29, 4", "", "14, 15, 18,\n4", "", "+", "", "7, 14, 17, 4", "", "29, 30, 4,\n34", "19, 30, 35,\n2", "10, 15, 36,\n28", "5, 34, 29, 4", "11, 2, 13,\n39", "3, 15, 40,\n14", "6, 3", "", "2, 15, 16", "15, 32, 19,\n13", "19, 32", "", "19, 10, 32,\n18", "15, 17, 30,\n26", "10, 35, 2,\n39", "30, 26", "26, 4", "29, 30, 6,\n13", "29, 9", "26, 28, 32,\n3", "2, 32", "22, 33, 28,\n1", "17, 2, 18,\n39", "13, 1, 26,\n24", "15, 17, 13,\n16", "15, 13, 10,\n1", "15, 30", "14, 1, 13", "2, 36, 26,\n18", "14, 30, 28,\n23", "10, 26, 34,\n2"],
  ["", "30, 2, 14,\n18", "", "26, 7, 9, 39", "", "+", "", "", "", "1, 18, 35,\n36", "10, 15, 36,\n37", "", "2, 38", "40", "", "2, 10, 19,\n30", "35, 39, 38", "", "", "", "17, 32", "17, 7, 30", "10, 14, 18,\n39", "30, 16", "10, 35, 4,\n18", "2, 18, 40, 4", "32, 35, 40,\n4", "26, 28, 32,\n3", "2, 29, 18,\n36", "27, 2, 39,\n35", "22, 1, 40", "40, 16", "16, 4", "16", "15, 16", "1, 18, 36", "2, 35, 30,\n18", "23", "10, 15, 17,\n7"],
  ["2, 26, 29,\n40", "", "1, 7, 4, 35", "", "1, 7, 4, 17", "", "+", "", "29, 4, 38,\n34", "15, 35, 36,\n37", "6, 35, 36,\n37", "1, 15, 29, 4", "28, 10, 1,\n39", "9, 14, 15, 7", "6, 35, 4", "", "34, 39, 10,\n18", "2, 13, 10", "35", "", "35, 6, 13,\n18", "7, 15, 13,\n16", "36, 39, 34,\n10", "2, 22", "2, 6, 34, 10", "29, 30, 7", "14, 1, 40,\n11", "26, 28", "25, 28, 2,\n16", "22, 21, 27,\n35", "17, 2, 40, 1", "29, 1, 40", "15, 13, 30,\n12", "10", "15, 29", "26, 1", "29, 26, 4", "35, 34, 16,\n24", "10, 6, 2, 34"],
  ["", "35, 10, 19,\n14", "19, 14", "35, 8, 2, 14", "", "", "", "+", "", "2, 18, 37", "24, 35", "7, 2, 35", "34, 28, 35,\n40", "9, 14, 17,\n15", "", "35, 34, 38", "35, 6, 4", "", "", "", "30, 6", "", "10, 39, 35,\n34", "", "35, 16, 32\n18", "35, 3", "2, 35, 16", "", "35, 10, 25", "34, 39, 19,\n27", "30, 18, 35,\n4", "35", "", "1", "", "1, 31", "2, 17, 26", "", "35, 37, 10,\n2"],
  ["2, 28, 13,\n38", "", "13, 14, 8", "", "29, 30, 34", "", "7, 29, 34", "", "+", "13, 28, 15,\n19", "6, 18, 38,\n40", "35, 15, 18,\n34", "28, 33, 1,\n18", "8, 3, 26, 14", "3, 19, 35, 5", "", "28, 30, 36,\n2", "10, 13, 19", "8, 15, 35,\n38", "", "19, 35, 38,\n2", "14, 20, 19,\n35", "10, 13, 28,\n38", "13, 26", "", "10, 19, 29,\n38", "11, 35, 27,\n28", "28, 32, 1,\n24", "10, 28, 32,\n25", "1, 28, 35,\n23", "2, 24, 35,\n21", "35, 13, 8, 1", "32, 28, 13,\n12", "34, 2, 28,\n27", "15, 10, 26", "10, 28, 4,\n34", "3, 34, 27,\n16", "10, 18", ""],
  ["8, 1, 37, 18", "18, 13, 1,\n28", "17, 19, 9,\n36", "28, 10", "19, 10, 15", "1, 18, 36,\n37", "15, 9, 12,\n37", "2, 36, 18,\n37", "13, 28, 15,\n12", "+", "18, 21, 11", "10, 35, 40,\n34", "35, 10, 21", "35, 10, 14,\n27", "19, 2", "", "35, 10, 21", "", "19, 17, 10", "1, 16, 36,\n37", "19, 35, 18,\n37", "14, 15", "8, 35, 40, 5", "", "10, 37, 36", "14, 29, 18,\n36", "3, 35, 13,\n21", "35, 10, 23,\n24", "28, 29, 37,\n36", "1, 35, 40,\n18", "13, 3, 36,\n24", "15, 37, 18,\n1", "1, 28, 3, 25", "15, 1, 11", "15, 17, 18,\n20", "26, 35, 10,\n18", "36, 37, 10,\n19", "2, 35", "3, 28, 35,\n37"],
  ["10, 36, 37,\n40", "13, 29, 10,\n18", "35, 10, 36", "35, 1, 14,\n16", "10, 15, 36,\n28", "10, 15, 36,\n37", "6, 35, 10", "35, 24", "6, 35, 36", "36, 35, 21", "+", "35, 4, 15,\n10", "35, 33, 2,\n40", "9, 18, 3, 40", "19, 3, 27", "", "35, 39, 19,\n2", "", "14, 24, 10,\n37", "", "10, 35, 14", "2, 36, 25", "10, 36, 3,\n37", "", "37, 36, 4", "10, 14, 36", "10, 13, 19,\n35", "6, 28, 25", "3, 35", "22, 2, 37", "2, 33, 27,\n18", "1, 35, 16", "11", "2", "35", "19, 1, 35", "2, 36, 37", "35, 24", "10, 14, 35,\n37"],
  ["8, 10, 29,\n40", "15, 10, 26,\n3", "29, 34, 5, 4", "13, 14, 10,\n7", "5, 34, 4, 10", "", "14, 4, 15,\n22", "7, 2, 35", "35, 15, 34,\n18", "35, 10, 37,\n40", "34, 15, 10,\n14", "+", "33, 1, 18, 4", "30, 14, 10,\n40", "14, 26, 9,\n25", "", "22, 14, 19,\n32", "13, 15, 32", "2, 6, 34, 14", "", "4, 6, 2", "14", "35, 29, 3, 5", "", "14, 10, 34,\n17", "36, 22", "10, 40, 16", "28, 32, 1", "32, 30, 40", "22, 1, 2, 35", "35, 1", "1, 32, 17,\n28", "32, 15, 26", "2, 13, 1", "1, 15, 29", "16, 29, 1,\n28", "15, 13, 39", "15, 1, 32", "17, 26, 34,\n10"],
  ["21, 35, 2,\n39", "26, 39, 1,\n40", "13, 15, 1,\n28", "37", "2, 11, 13", "39", "28, 10, 19,\n39", "34, 28, 35,\n40", "33, 15, 28,\n18", "10, 35, 21,\n16", "2, 35, 40", "22, 1, 18, 4", "+", "17, 9, 15", "13, 27, 10,\n35", "39, 3, 35,\n23", "35, 1, 32", "32, 3, 27,\n16", "13, 19", "27, 4, 29,\n18", "32, 35, 27,\n31", "14, 2, 39, 6", "2, 14, 30,\n40", "", "35, 27", "15, 32, 35", "", "13", "18", "35, 24, 30,\n18", "35, 40, 27,\n39", "35, 19", "32, 35, 30", "2, 35, 10,\n16", "35, 30, 34,\n2", "2, 35, 22,\n26", "35, 22, 39,\n23", "1, 8, 35", "23, 35, 40,\n3"],
  ["1, 8, 40, 15", "40, 26, 27,\n1", "1, 15, 8, 35", "15, 14, 28,\n26", "3, 34, 40,\n29", "9, 40, 28", "10, 15, 14,\n7", "9, 14, 17,\n15", "8, 13, 26,\n14", "10, 18, 3,\n14", "10, 3, 18,\n40", "10, 30, 35,\n40", "13, 17, 35", "+", "27, 3, 26", "", "30, 10, 40", "35, 19", "19, 35, 10", "35", "10, 26, 35,\n28", "35", "35, 28, 31,\n40", "", "29, 3, 28,\n10", "29, 10, 27", "11, 3", "3, 27, 16", "3, 27", "18, 35, 37,\n1", "15, 35, 22,\n2", "11, 3, 10,\n32", "32, 40, 25,\n2", "27, 11, 3", "15, 3, 32", "2, 13, 25,\n28", "27, 3, 15,\n40", "15", "29, 35, 10,\n14"],
  ["19, 5, 34,\n31", "", "2, 19, 9", "", "3, 17, 19", "", "10, 2, 19,\n30", "", "3, 35, 5", "19, 2, 16", "19, 3, 27", "14, 26, 28,\n25", "13, 3, 35", "27, 3, 10", "+", "", "19, 35, 39", "2, 19, 4, 35", "28, 6, 35,\n18", "", "19, 10, 35,\n38", "", "28, 27, 3,\n18", "10", "20, 10, 28,\n18", "3, 35, 10,\n40", "11, 2, 13", "3", "3, 27, 16,\n40", "22, 15, 33,\n28", "21, 39, 16,\n22", "27, 1, 4", "12, 27", "29, 10, 27", "1, 35, 13", "10, 4, 29,\n15", "19, 29, 39,\n35", "6, 10", "35, 17, 14,\n19"],
  ["", "6, 27, 19,\n16", "", "1, 40, 35", "", "", "", "35, 34, 38", "", "", "", "", "39, 3, 35,\n23", "", "", "+", "19, 18, 36,\n40", "", "", "", "16", "", "27, 16, 18,\n38", "10", "28, 20, 10,\n16", "3, 35, 31", "34, 27, 6,\n40", "10, 26, 24", "", "17, 1, 40,\n33", "22", "35, 10", "1", "1", "2", "", "25, 34, 6,\n35", "1", "20, 10, 16,\n38"],
  ["36,22, 6,\n38", "22, 35, 32", "15, 19, 9", "15, 19, 9", "3, 35, 39,\n18", "35, 38", "34, 39, 40,\n18", "35, 6, 4", "2, 28, 36,\n30", "35, 10, 3,\n21", "35, 39, 19,\n2", "14, 22, 19,\n32", "1, 35, 32", "10, 30, 22,\n40", "19, 13, 39", "19, 18, 36,\n40", "+", "32, 30, 21,\n16", "19, 15, 3,\n17", "", "2, 14, 17,\n25", "21, 17, 35,\n38", "21, 36, 29,\n31", "", "35, 28, 21,\n18", "3, 17, 30,\n39", "19, 35, 3,\n10", "32, 19, 24", "24", "22, 33, 35,\n2", "22, 35, 2,\n24", "26, 27", "26, 27", "4, 10, 16", "2, 18, 27", "2, 17, 16", "3, 27, 35,\n31", "26, 2, 19,\n16", "15, 28, 35"],
  ["19, 1, 32", "2, 35, 32", "19, 32, 16", "", "19, 32, 26", "", "2, 13, 10", "", "10, 13, 19", "26, 19, 6", "", "32, 30", "32, 3, 27", "35, 19", "2, 19, 6", "", "32, 35, 19", "+", "32, 1, 19", "32, 35, 1,\n15", "32", "13, 16, 1, 6", "13, 1", "1, 6", "19, 1, 26,\n17", "1, 19", "", "11, 15, 32", "3, 32", "15, 19", "35, 19, 32,\n39", "19, 35, 28,\n26", "28, 26, 19", "15, 17, 13,\n16", "15, 1, 1, 19", "6, 32, 13", "32, 15", "2, 26, 10", "2, 25, 16"],
  ["12,18,28,3\n1", "", "12, 28", "", "15, 19, 25", "", "35, 13, 18", "", "8, 35", "16, 26, 21,\n2", "23, 14, 25", "12, 2, 29", "19, 13, 17,\n24", "5, 19, 9, 35", "28, 35, 6,\n18", "", "19, 24, 3,\n14", "2, 15, 19", "+", "", "6, 19, 37,\n18", "12, 22, 15,\n24", "35, 24, 18,\n5", "", "35, 38, 19,\n18", "34, 23, 16,\n18", "19, 21, 11,\n27", "3, 1, 32", "", "1, 35, 6, 27", "2, 35, 6", "28, 26, 30", "19, 35", "1, 15, 17,\n28", "15, 17, 13,\n16", "2, 29, 27,\n28", "35, 38", "32, 2", "12, 28, 35"],
  ["", "19, 9, 6, 27", "", "", "", "", "", "", "", "36, 37", "", "", "27, 4, 29,\n18", "35", "", "", "", "19, 2, 35,\n32", "", "+", "", "", "28, 27, 18,\n31", "", "", "3, 35, 31", "10, 36, 23", "", "", "10, 2, 22,\n37", "19, 22, 18", "1, 4", "", "", "", "", "19, 35, 16,\n25", "", "1, 6"],
  ["8, 36, 38,\n31", "19, 26, 17,\n27", "1, 10, 35,\n37", "", "19, 38", "17, 32, 13,\n38", "35, 6, 38", "30, 6, 25", "15, 35, 2", "26, 2, 36,\n35", "22, 10, 35", "29, 14, 2,\n40", "35, 32, 15,\n31", "26, 10, 28", "19, 35, 10,\n38", "16", "2, 14, 17,\n25", "16, 6, 19", "16, 6, 19,\n37", "", "+", "10, 35, 38", "28, 27, 18,\n38", "10, 19", "35, 20, 10,\n6", "4, 34, 19", "19, 24, 26,\n31", "32, 15, 2", "32, 2", "19, 22, 31,\n2", "2, 35, 18", "26, 10, 34", "26, 35, 10", "35, 2, 10,\n34", "19, 17, 34", "20, 19, 30,\n34", "19, 35, 16", "28, 2, 17", "28, 35, 34"],
  ["15, 6, 19,\n28", "19, 6, 18, 9", "7, 2, 6, 13", "6, 38, 7", "15, 26, 17,\n30", "17, 7, 30,\n18", "7, 18, 23", "7", "16, 35, 38", "36, 38", "", "", "14, 2, 39, 6", "26", "", "", "19, 38, 7", "1, 13, 32,\n15", "", "", "3, 38", "+", "35, 27, 2,\n37", "19, 10", "10, 18, 32,\n7", "7, 18, 25", "11, 10, 35", "32", "", "21, 22, 35,\n2", "21, 35, 2,\n22", "", "35, 32, 1", "2, 19", "", "7, 23", "35, 3, 15,\n23", "2", "28, 10, 29,\n35"],
  ["35, 6, 23,\n40", "35, 6, 22,\n32", "14, 29, 10,\n39", "10, 28,24", "35, 2, 10,\n31", "10, 18, 39,\n31", "1, 29, 30,\n36", "3, 39, 18,\n31", "10, 13, 28,\n38", "14, 15, 18,\n40", "3, 36, 37,\n10", "29, 35, 3, 5", "2, 14, 30,\n40", "35, 28, 31,\n40", "28, 27, 3,\n18", "27, 16, 18,\n38", "21, 36, 39,\n31", "1, 6, 13", "35, 18, 24,\n5", "28, 27, 12,\n31", "28, 27, 18,\n38", "35, 27, 2,\n31", "+", "", "15, 18, 35,\n10", "6, 3, 10, 24", "10, 29, 39,\n35", "16, 34, 31,\n28", "35, 10, 24,\n31", "33, 22, 30,\n40", "10, 1, 34,\n29", "15, 34, 33", "32, 28, 2,\n24", "2, 35, 34,\n27", "15, 10, 2", "35, 10, 28,\n24", "35, 18, 10,\n13", "35, 10, 18", "28, 35, 10,\n23"],
  ["10, 24, 35", "10, 35, 5", "1, 26", "26", "30, 26", "30, 16", "", "2, 22", "26, 32", "", "", "", "", "", "10", "10", "", "19", "", "", "10, 19", "19, 10", "", "+", "24, 26, 28,\n32", "24, 28, 35", "10, 28, 23", "", "", "22, 10, 1", "10, 21, 22", "32", "27, 22", "", "", "", "35, 33", "35", "13, 23, 15"],
  ["10, 20, 37,\n35", "10, 20, 26,\n5", "15, 2, 29", "30, 24, 14,\n5", "26, 4, 5, 16", "10, 35, 17,\n4", "2, 5, 34, 10", "35, 16, 32,\n18", "", "10, 37,\n36,5", "37, 36,4", "4, 10, 34,\n17", "35, 3, 22, 5", "29, 3, 28,\n18", "20, 10, 28,\n18", "28, 20, 10,\n16", "35, 29, 21,\n18", "1, 19, 26,\n17", "35, 38, 19,\n18", "1", "35, 20, 10,\n6", "10, 5, 18,\n32", "35, 18, 10,\n39", "24, 26, 28,\n32", "+", "35, 38, 18,\n16", "10, 30, 4", "24, 34, 28,\n32", "24, 26, 28,\n18", "35, 18, 34", "35, 22, 18,\n39", "35, 28, 34,\n4", "4, 28, 10,\n34", "32, 1, 10", "35, 28", "6, 29", "18, 28, 32,\n10", "24, 28, 35,\n30", ""],
  ["35, 6, 18,\n31", "27, 26, 18,\n35", "29, 14, 35,\n18", "", "15, 14, 29", "2, 18, 40, 4", "15, 20, 29", "", "35, 29, 34,\n28", "35, 14, 3", "10, 36, 14,\n3", "35, 14", "15, 2, 17,\n40", "14, 35, 34,\n10", "3, 35, 10,\n40", "3, 35, 31", "3, 17, 39", "", "34, 29, 16,\n18", "3, 35, 31", "35", "7, 18, 25", "6, 3, 10, 24", "24, 28, 35", "35, 38, 18,\n16", "+", "18, 3, 28,\n40", "13, 2, 28", "33, 30", "35, 33, 29,\n31", "3, 35, 40,\n39", "29, 1, 35,\n27", "35, 29, 25,\n10", "2, 32, 10,\n25", "15, 3, 29", "3, 13, 27,\n10", "3, 27, 29,\n18", "8, 35", "13, 29, 3,\n27"],
  ["3, 8, 10, 40", "3, 10, 8, 28", "15, 9, 14, 4", "15, 29, 28,\n11", "17, 10, 14,\n16", "32, 35, 40,\n4", "3, 10, 14,\n24", "2, 35, 24", "21, 35, 11,\n28", "8, 28, 10, 3", "10, 24, 35,\n19", "35, 1, 16,\n11", "", "11, 28", "2, 35, 3, 25", "34, 27, 6,\n40", "3, 35, 10", "11, 32, 13", "21, 11, 27,\n19", "36, 23", "21, 11, 26,\n31", "10, 11, 35", "10, 35, 29,\n39", "10, 28", "10, 30, 4", "21, 28, 40,\n3", "+", "32, 3, 11,\n23", "11, 32, 1", "27, 35, 2,\n40", "35, 2, 40,\n26", "", "27, 17, 40", "1, 11", "13, 35, 8,\n24", "13, 35, 1", "27, 40, 28", "11, 13, 27", "1, 35, 29,\n38"],
  ["32, 35, 26,\n28", "28, 35, 25,\n26", "28, 26, 5,\n16", "32, 28, 3,\n16", "26, 28, 32,\n3", "26, 28, 32,\n3", "32, 13, 6", "", "28, 13, 32,\n24", "32, 2", "6, 28, 32", "6, 28, 32", "32, 35, 13", "28, 6, 32", "28, 6, 32", "10, 26, 24", "6, 19, 28,\n24", "6, 1, 32", "3, 6, 32", "", "3, 6, 32", "26, 32, 27", "10, 16, 31,\n28", "", "24, 34, 28,\n32", "2, 6, 32", "5, 11, 1, 23", "+", "", "28, 24, 22,\n26", "3, 33, 39,\n10", "6, 35, 25,\n18", "1, 13, 17,\n34", "1, 32, 13,\n11", "13, 35, 2", "27, 35, 10,\n34", "26, 24, 32,\n28", "28, 2, 10,\n34", "10, 34, 28,\n32"],
  ["28, 32, 13,\n18", "28, 35, 27,\n9", "10, 28, 29,\n37", "2, 32, 10", "28, 33, 29,\n32", "2, 29, 18,\n36", "32, 23, 2", "25, 10, 35", "10, 28, 32", "28, 19, 34,\n36", "3, 35", "32, 30, 40", "30, 18", "3, 27", "3, 27, 40", "", "19, 26", "3, 32", "32, 2", "", "32, 2", "13, 32, 2", "35, 31, 10,\n24", "", "32, 26, 28,\n18", "32, 30", "11, 32, 1", "", "+", "26, 28, 10,\n36", "4, 17, 34,\n26", "", "1, 32, 35,\n23", "25, 10", "", "26, 2, 18", "", "26, 28, 18,\n23", "10, 18, 32,\n39"],
  ["22, 21, 27,\n39", "2, 22, 13,\n24", "17, 1, 39, 4", "1, 18", "22, 1, 33,\n28", "27, 2, 39,\n35", "22, 23, 37,\n35", "34, 39, 19,\n27", "21, 22, 35,\n28", "13, 35, 39,\n18", "22, 2, 37", "22, 1, 3, 35", "35, 24, 30,\n18", "18, 35, 37,\n1", "22, 15, 33,\n28", "17, 1, 40,\n33", "22, 33, 35,\n2", "1, 19, 32,\n13", "1, 24, 6,\n27", "10, 2, 22,\n37", "19, 22, 31,\n2", "21, 22, 35,\n2", "33, 22, 19,\n40", "22, 10, 2", "35, 18, 34", "35, 33, 29,\n31", "27, 24, 2,\n40", "28, 33, 23,\n26", "26, 28, 10,\n18", "+", "", "24, 35, 2", "2, 25, 28,\n39", "35, 10, 2", "35, 11, 22,\n31", "22, 19, 29,\n40", "22, 19, 29,\n40", "33, 3, 34", "22, 35, 13,\n24"],
  ["19, 22, 15,\n39", "35, 22, 1,\n39", "17, 15, 16,\n22", "", "17, 2, 18,\n39", "22, 1, 40", "17, 2, 40", "30, 18, 35,\n4", "35, 28, 3,\n23", "35, 28, 1,\n40", "2, 33, 27,\n18", "35, 1", "35, 40, 27,\n39", "15, 35, 22,\n2", "15, 22, 33,\n31", "21, 39, 16,\n22", "22, 35, 2,\n24", "19, 24, 39,\n32", "2, 35, 6", "19, 22, 18", "2, 35, 18", "21, 35, 2,\n22", "10, 1, 34", "10, 21, 29", "1, 22", "3, 24, 39, 1", "24, 2, 40,\n39", "3, 33, 26", "4, 17, 34,\n26", "", "+", "", "", "", "", "19, 1, 31", "2, 21, 27, 1", "2", "22, 35, 18,\n39"],
  ["28, 29, 15,\n16", "1, 27, 36,\n13", "1, 29, 13,\n17", "15, 17, 27", "13, 1, 26,\n12", "16, 40", "13, 29, 1,\n40", "35", "35, 13, 8, 1", "35, 12", "35, 19, 1,\n37", "1, 28, 13,\n27", "11, 13, 1", "1, 3, 10, 32", "27, 1, 4", "35, 16", "27, 26, 18", "28, 24, 27,\n1", "28, 26, 27,\n1", "1, 4", "27, 1, 12,\n24", "19, 35", "15, 34, 33", "32, 24, 18,\n16", "35, 28, 34,\n4", "35, 23, 1,\n24", "", "1, 35, 12,\n18", "", "24, 2", "", "+", "2, 5, 13, 16", "35, 1, 11, 9", "2, 13, 15", "27, 26, 1", "6, 28, 11, 1", "8, 28, 1", "35, 1, 10,\n28"],
  ["25, 2, 13,\n15", "6, 13, 1, 25", "1, 17, 13,\n12", "", "1, 17, 13,\n16", "18, 16, 15,\n39", "1, 16, 35,\n15", "4, 18, 39,\n31", "18, 13, 34", "28, 13 35", "2, 32, 12", "15, 34, 29,\n28", "32, 35, 30", "32, 40, 3,\n28", "29, 3, 8, 25", "1, 16, 25", "26, 27, 13", "13, 17, 1,\n24", "1, 13, 24", "", "35, 34, 2,\n10", "2, 19, 13", "28, 32, 2,\n24", "4, 10, 27,\n22", "4, 28, 10,\n34", "12, 35", "17, 27, 8,\n40", "25, 13, 2,\n34", "1, 32, 35,\n23", "2, 25, 28,\n39", "", "2, 5, 12", "+", "12, 26, 1,\n32", "15, 34, 1,\n16", "32, 26, 12,\n17", "", "1, 34, 12, 3", "15, 1, 28"],
  ["2, 27 35,\n11", "2, 27, 35,\n11", "1, 28, 10,\n25", "3, 18, 31", "15, 13, 32", "16, 25", "25, 2, 35,\n11", "1", "34, 9", "1, 11, 10", "13", "1, 13, 2, 4", "2, 35", "11, 1, 2, 9", "11, 29, 28,\n27", "1", "4, 10", "15, 1, 13", "15, 1, 28,\n16", "", "15, 10, 32,\n2", "15, 1, 32,\n19", "2, 35, 34,\n27", "", "32, 1, 10,\n25", "2, 28, 10,\n25", "11, 10, 1,\n16", "10, 2, 13", "25, 10", "35, 10, 2,\n16", "", "1, 35, 11,\n10", "1, 12, 26,\n15", "+", "7, 1, 4, 16", "35, 1, 13,\n11", "", "34, 35, 7,\n13", "1, 32, 10"],
  ["1, 6, 15, 8", "19, 15, 29,\n16", "35, 1, 29, 2", "1, 35, 16", "35, 30, 29,\n7", "15, 16", "15, 35, 29", "", "35, 10, 14", "15, 17, 20", "35, 16", "15, 37, 1, 8", "35, 30, 14", "35, 3, 32, 6", "13, 1, 35", "2, 16", "27, 2, 3, 35", "6, 22, 26, 1", "19, 35, 29,\n13", "", "19, 1, 29", "18, 15, 1", "15, 10, 2,\n13", "", "35, 28", "3, 35, 15", "35, 13, 8,\n24", "35, 5, 1, 10", "", "35, 11, 32,\n31", "", "1, 13, 31", "15, 34, 1,\n16", "1, 16, 7, 4", "+", "15, 29, 37,\n28", "1", "27, 34, 35", "35, 28, 6,\n37"],
  ["26, 30, 34,\n36", "2, 26, 35,\n39", "1, 19, 26,\n24", "26", "14, 1, 13,\n16", "6, 36", "34, 26, 6", "1, 16", "34, 10, 28", "26, 16", "19, 1, 35", "29, 13, 28,\n15", "2, 22, 17,\n19", "2, 13, 28", "10, 4, 28,\n15", "", "2, 17, 13", "24, 17, 13", "27, 2, 29,\n28", "", "20, 19, 30,\n34", "10, 35, 13,\n2", "35, 10, 28,\n29", "", "6, 29", "13, 3, 27,\n10", "13, 35, 1", "2, 26, 10,\n34", "26, 24, 32", "22, 19, 29,\n40", "19, 1", "27, 26, 1,\n13", "27, 9, 26,\n24", "1, 13", "29, 15, 28,\n37", "+", "15, 10, 37,\n28", "15, 1, 24", "12, 17, 28"],
  ["27, 26, 28,\n13", "6, 13, 28, 1", "16, 17, 26,\n24", "26", "2, 13, 18,\n17", "2, 39, 30,\n16", "29, 1, 4, 16", "2, 18, 26,\n31", "3, 4, 16, 35", "30, 28, 40,\n19", "35, 36, 37,\n32", "27, 13, 1,\n39", "11, 22, 39,\n30", "27, 3, 15,\n28", "19, 29, 39,\n25", "25, 34, 6,\n35", "3, 27, 35,\n16", "2, 24, 26", "35, 38", "19, 35, 16", "18, 1, 16,\n10", "35, 3, 15,\n19", "1, 18, 10,\n24", "35, 33, 27,\n22", "18, 28, 32,\n9", "3, 27, 29,\n18", "27, 40, 28,\n8", "26, 24, 32,\n28", "", "22, 19, 29,\n28", "2, 21", "5, 28, 11,\n29", "2, 5", "12, 26", "1, 15", "15, 10, 37,\n28", "+", "34, 21", "35, 18"],
  ["28, 26, 18,\n35", "28, 26, 35,\n10", "14, 13, 17,\n28", "23", "17, 14, 13", "", "35, 13, 16", "", "28, 10", "2, 35", "13, 35", "15, 32, 1,\n13", "18, 1", "25, 13", "6, 9", "", "26, 2, 19", "8, 32, 19", "2, 32, 13", "", "28, 2, 27", "23, 28", "35, 10, 18,\n5", "35, 33", "24, 28, 35,\n30", "35, 13", "11, 27, 32", "28, 26, 10,\n34", "28, 26, 18,\n23", "2, 33", "2", "1, 26, 13", "1, 12, 34, 3", "1, 35, 13", "27, 4, 1,\n35", "15, 24, 10", "34, 27, 25", "+", "5, 12, 35,\n26"],
  ["35, 26, 24,\n37", "28, 27, 15,\n3", "18, 4, 28,\n38", "30, 7, 14,\n26", "10, 26, 34,\n31", "10, 35, 17,\n7", "2, 6, 34, 10", "35, 37, 10,\n2", "", "28, 15, 10,\n36", "10, 37, 14", "14, 10, 34,\n40", "35, 3, 22,\n39", "29, 28, 10,\n18", "35, 10, 2,\n18", "20, 10, 16,\n38", "35, 21, 28,\n10", "26, 17, 19,\n1", "35, 10, 38,\n19", "1", "35, 20, 10", "28, 10, 29,\n35", "28, 10, 35,\n23", "13, 15, 23", "", "35, 38", "1, 35, 10,\n38", "1, 10, 34,\n28", "18, 10, 32,\n1", "22, 35, 13,\n24", "35, 22, 18,\n39", "35, 28, 2,\n24", "1, 28, 7, 10", "1, 32, 10,\n25", "1, 35, 28,\n37", "12, 17, 28,\n24", "35, 18, 27,\n2", "5, 12, 35,\n26", "+"]
]
```
<!-- END TRIZ RAW LEDGER -->

</details>

## Reproduce the geometric checks

Run from the repository root with Poppler, Python, and Node installed. This checks
raw source characters and the published data against the source plus the single
authorized (19,1) exception. All generated extraction files stay in a temporary
directory; the audit does not regenerate or change repository data.

```sh
export TRIZ_AUDIT_DIR="$(mktemp -d)"
pdftotext -bbox-layout docs/Contradiction_Matrix.pdf "$TRIZ_AUDIT_DIR/words.html"
pdftocairo -svg docs/Contradiction_Matrix.pdf "$TRIZ_AUDIT_DIR/source.svg"
python3 - <<'PY'
import collections
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import xml.etree.ElementTree as E

work = Path(os.environ['TRIZ_AUDIT_DIR'])
doc = Path('docs/triz-matrix-validation.md').read_text()
ledger = json.loads(doc.split('<!-- BEGIN TRIZ RAW LEDGER -->\n```json\n')[1].split('\n```')[0])
assert len(ledger) == 39 and all(len(row) == 39 for row in ledger)
assert hashlib.sha256(json.dumps(ledger, separators=(',', ':')).encode()).hexdigest() == (
    '7232c30140807b796854c2bfb505d299cc0e024ac8cfb2878cf8ad78b5113e6d'
)
assert hashlib.sha256(Path('docs/Contradiction_Matrix.pdf').read_bytes()).hexdigest() == (
    'bb449a4e80ce290eced450e3ce6c19f486f9c7859a4f080e49a8a2642975c1d5'
)
ns = {'p': 'http://www.w3.org/1999/xhtml', 's': 'http://www.w3.org/2000/svg'}
words = E.parse(work / 'words.html').getroot().findall('.//p:word', ns)
x0, y0, dx, dy = 118.68, 157.80, 14.64, 8.40
cells = {(r, c): [] for r in range(1, 40) for c in range(1, 40)}
for word in words:
    box = {key: float(value) for key, value in word.attrib.items()}
    x = (box['xMin'] + box['xMax']) / 2
    y = (box['yMin'] + box['yMax']) / 2
    if x0 < x < x0 + 39 * dx and y0 < y < y0 + 39 * dy:
        c, r = int((x - x0) // dx) + 1, int((y - y0) // dy) + 1
        assert x0 + (c - 1) * dx < box['xMin'] < box['xMax'] < x0 + c * dx
        assert y0 + (r - 1) * dy < box['yMin'] < box['yMax'] < y0 + r * dy
        cells[r, c].append((round(box['yMin'], 2), box['xMin'], word.text))
assert sum(map(len, cells.values())) == 4233
for (r, c), positioned in cells.items():
    lines = collections.defaultdict(list)
    for y, x, text in sorted(positioned):
        lines[y].append(text)
    raw = '\n'.join(' '.join(line) for line in lines.values())
    assert raw == ledger[r - 1][c - 1], (r, c, raw)

svg = E.parse(work / 'source.svg').getroot()
# Source-specific font glyph mapping, checked against rendered source digits.
chars = dict(enumerate(['+', '1', '5', ',', ' ', '8', '2', '9', '3', '4', '7', '0', '6']))
glyph_cells = {(r, c): [] for r in range(1, 40) for c in range(1, 40)}
for use in svg.findall('.//s:use', ns):
    x, y = float(use.attrib.get('x', 0)), float(use.attrib.get('y', 0))
    if x0 < x < x0 + 39 * dx and y0 < y < y0 + 39 * dy:
        name = use.attrib['{http://www.w3.org/1999/xlink}href']
        assert name.startswith('#glyph-3-'), name
        c, r = int((x - x0) // dx) + 1, int((y - y0) // dy) + 1
        glyph_cells[r, c].append((y, x, chars[int(name.split('-')[-1])]))
assert sum(map(len, glyph_cells.values())) == 13473
for (r, c), positioned in glyph_cells.items():
    lines = collections.defaultdict(list)
    for y, x, char in sorted(positioned):
        lines[y].append(char)
    raw = '\n'.join(''.join(line).strip() for line in lines.values())
    assert re.sub(r'[ \t]', '', raw) == re.sub(r'[ \t]', '', ledger[r - 1][c - 1]), (r, c)

xs, ys = set(), set()
for path in svg.findall('.//s:path', ns):
    if path.attrib.get('fill') != 'rgb(0%, 0%, 0%)':
        continue
    points = re.findall(r'(?:M|L) ([\d.]+) ([\d.]+)', path.attrib.get('d', ''))
    if not points:
        continue
    x, y = [float(p[0]) for p in points], [float(p[1]) for p in points]
    if max(x) - min(x) < .25 and max(y) - min(y) > 300 and 118.5 < min(x) < 690:
        xs.add(round((min(x) + max(x)) / 2, 2))
    if max(y) - min(y) < .25 and max(x) - min(x) > 570 and 157.6 < min(y) < 486:
        ys.add(round((min(y) + max(y)) / 2, 2))
assert len(xs) == len(ys) == 40
assert all(abs(x - (x0 + i * dx)) < .01 for i, x in enumerate(sorted(xs)))
assert all(abs(y - (y0 + i * dy)) < .01 for i, y in enumerate(sorted(ys)))

counts = collections.Counter('blank' if raw == '' else 'plus' if raw == '+' else 'numbers'
                             for row in ledger for raw in row)
assert counts == {'blank': 234, 'plus': 39, 'numbers': 1248}
assert all((raw == '+') == (r == c)
           for r, row in enumerate(ledger) for c, raw in enumerate(row))
assert ledger[18][0] == '12,18,28,3\n1'
print('PASS: all 1521 raw cell texts, 4233 words, 13473 glyphs, 80 grid rules, counts and diagonals')

published = json.loads(subprocess.run([
    'node', '--input-type=module', '-e', '''
import { TRIZ_CONTRADICTION_MATRIX } from './src/lib/triz/trizContradictionMatrix.js';
import { TRIZ_ENGINEERING_PARAMETERS } from './src/lib/triz/trizEngineeringParameters.js';
console.log(JSON.stringify({ matrix: TRIZ_CONTRADICTION_MATRIX, parameters: TRIZ_ENGINEERING_PARAMETERS }));
'''], check=True, capture_output=True, text=True).stdout)
parameters = published['parameters']
assert len(parameters) == 39
for r, parameter in enumerate(parameters, 1):
    labels = [w for w in words if 69 < float(w.attrib['xMin']) < 118
              and y0 + (r - 1) * dy < (float(w.attrib['yMin']) + float(w.attrib['yMax'])) / 2 < y0 + r * dy]
    labels.sort(key=lambda w: float(w.attrib['xMin']))
    assert parameter == {'id': r, 'name': ' '.join(w.text for w in labels)}, r
matrix = published['matrix']
keys = {str(i) for i in range(1, 40)}
assert set(matrix) == keys
exceptions = {(19, 1): [12, 18, 28, 31]}
for r, row in enumerate(ledger, 1):
    assert set(matrix[str(r)]) == keys
    for c, raw in enumerate(row, 1):
        principles = exceptions.get((r, c), [int(n) for n in re.findall(r'\d+', raw)])
        assert all(1 <= n <= 40 for n in principles)
        expected = {'principles': principles, 'sourceMarker': '+' if raw == '+' else None}
        assert matrix[str(r)][str(c)] == expected, (r, c, expected, matrix[str(r)][str(c)])
print('PASS: all 39 parameter labels and all 1521 published numeric/blank/plus cells')
print('Only external-verification exception: (19,1) = [12,18,28,31], supplied by the user; unresolved = 0')
PY
```

To reproduce visual tiles, render each combination of starting row/column
`1, 11, 21, 31`. At 600 dpi, use these pixel crop bounds (zero-based page origin):

```text
x = floor((118.68 + (startingColumn - 1) * 14.64 - 0.3) * 600 / 72)
y = floor((157.80 + (startingRow - 1) * 8.40 - 0.3) * 600 / 72)
width  = ceil((min(10, 40 - startingColumn) * 14.64 + 0.6) * 600 / 72)
height = ceil((min(10, 40 - startingRow) * 8.40 + 0.6) * 600 / 72)
```

Pass these as `pdftoppm -r 600 -x X -y Y -W WIDTH -H HEIGHT -png -singlefile
 docs/Contradiction_Matrix.pdf OUTPUT_PREFIX`. Recheck the actual rendered source,
not a generated table of extracted values. For the externally resolved (19,1) cell, a
1,440 dpi crop is reproducible with `-x 2363 -y 6169 -W 320 -H 194`.
