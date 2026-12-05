# 4 · UI design system

**Mood:** understated luxury — a dental *atelier*, not a hospital. Midnight ink, warm porcelain, champagne gold, a breath of clinical mist.
Tokens live in [`apps/web/src/app/globals.css`](../apps/web/src/app/globals.css) (`@theme`, Tailwind v4).

## Colour

| Token | Hex | Use |
|---|---|---|
| `ink-950 / 900 / 800` | `#06090f` `#0b111c` `#141c2b` | Dark heroes, footer, primary buttons |
| `ink-700 … 300` | `#1f293b` → `#9aa1b0` | Text hierarchy on light |
| `porcelain-50 / 100 / 200` | `#fcfbf8` `#f7f4ee` `#efe9df` | Page backgrounds, cards, wells |
| `champagne-300 / 400` | `#e6d2a3` `#d4b87f` | Accents **on dark only** |
| `champagne-500` | `#b8935a` | Fills, rules, icons (not small text) |
| `champagne-700` | `#6f5530` | Gold-toned **text on light** (WCAG AA) |
| `mist-100 / 500 / 700` | `#eef5f3` `#6f9690` `#3e5f5a` | Calm clinical highlights |
| `success / warning / danger` | `#2f7d5b` `#b7791f` `#b42318` | Status — always with icon/label |

Contrast rule: champagne below 700 is never used for body text on light surfaces.

## Typography

| Role | Face | Notes |
|---|---|---|
| Display (h1–h3, quotes) | **Cormorant Garamond** 400–600, italic for emphasis | `next/font` self-hosted, `display: swap` |
| UI & body | **Manrope** | 15–17 px body, 1.6–1.8 line-height |
| Eyebrows | Manrope 600, 0.28em tracking, uppercase | Section labels |
| Data (admin) | Manrope, `tabular-nums` only in tables/axes | Large figures stay proportional |

## Surfaces & effects

- **Glassmorphism**: `.glass` (dark) and `.glass-light` — gradient translucency + `backdrop-filter: blur(16–18px) saturate(140–160%)` + hairline border + inner highlight. Used sparingly on floating cards over imagery.
- **Grain**: `.grain` adds an SVG-noise overlay to dark sections for a printed, tactile feel.
- **Radii**: 12 px inputs, 16–24 px cards, 32–40 px feature panels, full-round buttons.
- **Shadows**: `soft` (resting), `lift` (hover/dialogs), `glow` (gold focus moments).

## Motion

| Tool | Where | Rule |
|---|---|---|
| **GSAP** (+ ScrollTrigger) | Home hero: ring choreography, card float-in, scroll parallax | Lazy-imported after hydration; headline is never animated (fast LCP) |
| **Framer Motion** (`LazyMotion` + `m`) | `Reveal` / `Stagger` scroll reveals | Features code-split (~15 kB); `once: true` |
| CSS | marquee, float, shimmer | All disabled under `prefers-reduced-motion` |

Easing: `cubic-bezier(0.22, 1, 0.36, 1)` ("luxe") everywhere.

## Components

`components/ui` — shadcn-style, owned in-repo: `Button` (gold · ink · outline · outline-light · ghost · soft · danger · success · link; sm/md/lg/icon; `loading`), `Card*`, `Badge` (8 tones), `Input/Textarea/Select/Field/Checkbox`, `Skeleton`, `EmptyState`, Radix `Accordion`, `Tabs`, `Dialog`.

`components/site` — `Logo/Monogram`, `SiteHeader` (transparent over dark heroes → frosted on scroll), `SiteFooter`, `PageHero`, `SectionHeading`, `CtaBand`, `FactsRow`, `ServiceGlyph` (fine-line SVG icon set), `DoctorPortrait` (generative placeholder), `BeforeAfter` (accessible range-input slider), `MapFacade`, `WhatsAppFab`, `JsonLd`.

## Data visualisation (admin)

Custom SVG charts (`components/admin/charts.tsx`) — no chart library. Palette validated with a colour-vision-deficiency checker against the white card surface:

| Slot | Hex | |
|---|---|---|
| 1 | `#c08a3e` champagne | single-series default |
| 2 | `#3a5f9e` indigo | |
| 3 | `#16968a` teal | |

All-pairs CVD ΔE ≥ 10.3, normal-vision ΔE ≥ 17.6, contrast ≥ 3:1; ordinal funnel ramp `#d0a15a → #a87530 → #6f4c1c`.
Marks: ≤ 24 px bars, 4 px rounded data-end, 2 px surface gap between stacked segments, hairline solid grid, legend for ≥ 2 series, hover + keyboard-focus tooltips, and a "Table view" under every chart.

## Accessibility checklist (built in)

Skip link · landmark regions · one `h1` per page · visible focus ring (champagne, 3 px offset) · form fields with labels, `aria-invalid`, `aria-describedby` errors · `role="alert"` / `role="status"` for async results · keyboard-operable sliders, tabs, dialogs (Radix) · `aria-current` navigation · reduced-motion support · colour never the only signal (badges carry text, risk pills carry %).
