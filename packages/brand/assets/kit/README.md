# Uredan identity kit

Logo exports, the organization avatar, README banners, and repository social previews for
Uredan's GitHub presence. Every file follows
[`docs/design/brand-guidelines.md`](../../../../docs/design/brand-guidelines.md): the fixed 64-unit
circular mark, the lowercase `uredan` wordmark in Figtree Semibold, Stone neutral surfaces, the
static `day` phase for the avatar, and the static `sunset` phase for banners and social artwork.

![Contact sheet of every export on light and dark surfaces](./uredan-kit-contact-sheet.png)

## Files

- `source/`: editable SVG with live Figtree text and stable element IDs.
- `logos/`: day and sunset marks and horizontal lockups, as outlined SVG and transparent PNG.
- `avatar/`: the organization avatar on a solid Stone-50 square.
- `banners/`: light and dark README banners for the organization and both plugins.
- `social/`: one repository social preview per repository.
- `uredan-kit-contact-sheet.png`: every export at review sizes, with artboards and safe space
  outlined.

| Use                                    | SVG                                              | PNG                                              | PNG size   |
| -------------------------------------- | ------------------------------------------------ | ------------------------------------------------ | ---------- |
| Day mark, light or dark backgrounds    | `logos/uredan-mark-day.svg`                      | `logos/uredan-mark-day.png`                      | 512 × 512  |
| Sunset mark, light or dark backgrounds | `logos/uredan-mark-sunset.svg`                   | `logos/uredan-mark-sunset.png`                   | 512 × 512  |
| Day lockup, Stone-950 wordmark         | `logos/uredan-lockup-day-on-light.svg`           | `logos/uredan-lockup-day-on-light.png`           | 1280 × 512 |
| Day lockup, Stone-50 wordmark          | `logos/uredan-lockup-day-on-dark.svg`            | `logos/uredan-lockup-day-on-dark.png`            | 1280 × 512 |
| Sunset lockup, Stone-950 wordmark      | `logos/uredan-lockup-sunset-on-light.svg`        | `logos/uredan-lockup-sunset-on-light.png`        | 1280 × 512 |
| Sunset lockup, Stone-50 wordmark       | `logos/uredan-lockup-sunset-on-dark.svg`         | `logos/uredan-lockup-sunset-on-dark.png`         | 1280 × 512 |
| Organization avatar                    | `avatar/uredan-avatar-day.svg`                   | `avatar/uredan-avatar-day.png`                   | 512 × 512  |
| Organization README, light             | `banners/uredan-banner-org-light.svg`            | `banners/uredan-banner-org-light.png`            | 1600 × 400 |
| Organization README, dark              | `banners/uredan-banner-org-dark.svg`             | `banners/uredan-banner-org-dark.png`             | 1600 × 400 |
| Claude plugin README, light            | `banners/uredan-banner-claude-light.svg`         | `banners/uredan-banner-claude-light.png`         | 1600 × 400 |
| Claude plugin README, dark             | `banners/uredan-banner-claude-dark.svg`          | `banners/uredan-banner-claude-dark.png`          | 1600 × 400 |
| Cursor plugin README, light            | `banners/uredan-banner-cursor-light.svg`         | `banners/uredan-banner-cursor-light.png`         | 1600 × 400 |
| Cursor plugin README, dark             | `banners/uredan-banner-cursor-dark.svg`          | `banners/uredan-banner-cursor-dark.png`          | 1600 × 400 |
| `.github` social preview               | `social/uredan-social-preview-dot-github.svg`    | `social/uredan-social-preview-dot-github.png`    | 1280 × 640 |
| `uredan` social preview                | `social/uredan-social-preview-uredan.svg`        | `social/uredan-social-preview-uredan.png`        | 1280 × 640 |
| `uredan-claude-plugin` social preview  | `social/uredan-social-preview-claude-plugin.svg` | `social/uredan-social-preview-claude-plugin.png` | 1280 × 640 |
| `uredan-cursor-plugin` social preview  | `social/uredan-social-preview-cursor-plugin.svg` | `social/uredan-social-preview-cursor-plugin.png` | 1280 × 640 |

Each export has a source with the same name in `source/`. Exports are generated; do not edit
them. Change the source, then run this from the repository root:

```sh
pnpm brand:kit
```

The generator outlines every `<text>` element with the static Figtree 500 and 600 faces from
`@fontsource/figtree` and their OpenType kerning, writes portable SVG that renders without the
font installed, and rasterizes each PNG at its declared size. Sources support one start-anchored
line per `<text>` element with numeric `x`, `y`, `font-size`, and `letter-spacing`; the generator
rejects anything else rather than guess. `scripts/generate-brand-kit.test.mjs` fails when an
export drifts from its source.

### Logos

The tight 64-unit product artwork stays in [`../optimized`](../optimized). Logo artboards here
add clear space on every side, so they can be placed without measuring.

- **Marks:** 96 × 96 units with the 64-unit master at (16, 16). The circle keeps 18 units of clear
  space, above the required 15 (one quarter of its 60-unit diameter). The mark carries no
  background-dependent color, so one file serves light and dark backgrounds; the contact sheet
  shows both.
- **Lockups:** 240 × 96 units with the master lockup at (16, 16): 18 units of clear space around
  the mark and 16.5 after the wordmark. Use `on-light` (Stone-950 `#0c0a09` wordmark) on white,
  Stone-50, or Stone-100, and `on-dark` (Stone-50 `#fafaf9` wordmark) on Stone-900, Stone-950, or
  GitHub dark.

## Placement map

GitHub shows each asset in a different place, and each is configured separately.

| Asset                                            | Destination                                | How to place                                                                                                        |
| ------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `avatar/uredan-avatar-day.png`                   | `uredan-app` organization profile picture  | Organization **Settings → Profile → Profile picture**. This avatar also appears beside every repository in the org. |
| Organization banners (SVG)                       | `uredan-app/.github` → `profile/README.md` | Commit to `profile/assets/`, then use the organization snippet below.                                               |
| Claude banners (SVG)                             | `uredan-app/uredan-claude-plugin` README   | Generated repository: add to the public distribution, never edit the public repository by hand. See below.          |
| Cursor banners (SVG)                             | `uredan-app/uredan-cursor-plugin` README   | Generated repository: add to the public distribution, never edit the public repository by hand. See below.          |
| `social/uredan-social-preview-dot-github.png`    | `uredan-app/.github`                       | Repository **Settings → General → Social preview → Edit → Upload an image**.                                        |
| `social/uredan-social-preview-uredan.png`        | `uredan-app/uredan` (private)              | Prepared for later: the first upload is currently unavailable for this repository. Upload when GitHub allows it.    |
| `social/uredan-social-preview-claude-plugin.png` | `uredan-app/uredan-claude-plugin`          | Repository **Settings → General → Social preview → Edit → Upload an image**.                                        |
| `social/uredan-social-preview-cursor-plugin.png` | `uredan-app/uredan-cursor-plugin`          | Repository **Settings → General → Social preview → Edit → Upload an image**.                                        |

Use the SVG banners in READMEs: they stay sharp at any display density. The PNG banners are
fallbacks for places that do not render SVG. Upload only the PNG social previews; GitHub does not
accept SVG there, and each repository's preview is configured separately rather than inherited
from the organization.

### Organization profile README

Replace the current lockup `<picture>` and the `<h1>` headline in `profile/README.md` with the
banner. The headline now lives in the banner and its alt text; keep the description, the
**Start planning** links, and the alpha note as live README text. Organization profile READMEs need
absolute image URLs.

```html
<p align="center">
  <a href="https://uredan.com">
    <picture>
      <source
        media="(prefers-color-scheme: dark)"
        srcset="
          https://raw.githubusercontent.com/uredan-app/.github/main/profile/assets/uredan-banner-org-dark.svg
        "
      />
      <source
        media="(prefers-color-scheme: light)"
        srcset="
          https://raw.githubusercontent.com/uredan-app/.github/main/profile/assets/uredan-banner-org-light.svg
        "
      />
      <img
        src="https://raw.githubusercontent.com/uredan-app/.github/main/profile/assets/uredan-banner-org-light.svg"
        alt="Uredan: Make today fit. Keep everything else close."
        width="800"
      />
    </picture>
  </a>
</p>
```

### Plugin READMEs

The plugin repositories are generated from this repository by
`scripts/build-public-plugin-distribution.mjs`, from the templates in
`scripts/templates/public-plugins/`. The builder includes both light and dark SVG banners in
each target's closed file list, and the templates place the banner above their heading. Claude's
banners live in `plugins/uredan/assets` so the installed plugin README can use them too; Cursor's
live in its root `assets` directory. The distribution accepts text files only and rejects binary
content such as PNG. Keep the install steps, workflow list, and review status as live text.

```html
<picture>
  <source
    media="(prefers-color-scheme: dark)"
    srcset="plugins/uredan/assets/uredan-banner-claude-dark.svg"
  />
  <source
    media="(prefers-color-scheme: light)"
    srcset="plugins/uredan/assets/uredan-banner-claude-light.svg"
  />
  <img
    src="plugins/uredan/assets/uredan-banner-claude-light.svg"
    alt="Uredan for Claude"
    width="800"
    height="200"
  />
</picture>
```

The bundled Claude README uses `assets/uredan-banner-claude-*.svg` relative to its own directory.
Cursor uses `assets/uredan-banner-cursor-*.svg` with `alt="Uredan for Cursor"`.

## Suggested alt text

| Asset                               | Alt text                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| Marks                               | `Uredan`. Use empty alt when visible text beside the mark already says Uredan.         |
| Lockups                             | `Uredan`                                                                               |
| Organization avatar                 | `Uredan`. GitHub writes its own avatar alt text; use this wherever you embed the file. |
| Organization banner, light and dark | `Uredan: Make today fit. Keep everything else close.`                                  |
| Claude banner, light and dark       | `Uredan for Claude`                                                                    |
| Cursor banner, light and dark       | `Uredan for Cursor`                                                                    |
| `.github` social preview            | `Uredan on GitHub: Company and public source`                                          |
| `uredan` social preview             | `Uredan: A calm daily planner`                                                         |
| Claude plugin social preview        | `Uredan for Claude: Planner workflows for Claude`                                      |
| Cursor plugin social preview        | `Uredan for Cursor: Planner workflows for Cursor`                                      |

Social previews have no alt field on GitHub. Platforms that unfurl a repository link use its name
and description, so keep those accurate.

## Composition

All banners and social previews share one composition: the sunset mark on the left, then text
starting at the master lockup's wordmark offset (82 units from the mark's 64-unit box).

- **README banners, 1600 × 400:** Stone-50 panel with a Stone-200 border on light; Stone-900 with
  a 12% white border on dark; 28 px corners (the `lg` radius at 2×). The mark is 187.5 px with
  106 px to every edge. The organization headline is two lines of Figtree Semibold at 84 px:
  **Make today fit.** in the strong text color and **Keep everything else close.** in the
  secondary color. Plugin titles are one 100 px line.
- **Social previews, 1280 × 640:** solid Stone-50, no border or corners, so platforms can frame
  and crop them. Content stays inside an 80 px safe space; the mark is 225 px. Title at 100 px
  Figtree Semibold, subtitle at 52 px Figtree Medium in Stone-600.
- **Organization avatar, 512 × 512:** the day mark at 4.5× (270 px) centered on solid Stone-50,
  leaving 121 px to a circular crop.

Claude and Cursor appear only as words in a title or subtitle. The kit uses no partner logos,
partner colors, or wording about marketplace review or public connection availability. Gradients
stay inside the mark, and every mark keeps the single bounded brand shadow.

## Verification

`pnpm test:scripts` runs `scripts/generate-brand-kit.test.mjs`, which checks every export for:

- **Geometry:** one circle, its gradient from lower left to upper right at the master's 8 → 56
  unit offsets, the phase's token stops, and one Stone-950 18% drop shadow scaled from 0.5 units
  and clipped to the mark's 64-unit box. No radial gradients, glows, or strokes.
- **Typography:** live Figtree 500 or 600 in each source, no remaining `<text>` or font
  references in exports, and a wordmark that reproduces the master lockup's metrics.
- **Synchronization:** each SVG export is byte-identical to a fresh build of its source, and each
  PNG is within one level on average.
- **Dimensions and size:** every PNG at its declared size and under 1 MB. Logos are transparent;
  the avatar and social previews are opaque.
- **Clear space:** at least one quarter of the mark diameter between the circle and any text or
  artboard edge.
- **Safe space:** every visible social preview pixel inside the 80 px inset.
- **Readability:** titles at least 24 px at a 320 px social preview width and 18 px at a 360 px
  mobile README width; subtitles at least 12 px.
- **Contrast:** every text color at least 4.5:1 (WCAG AA for normal text) on its surface.
- **Crops:** avatar content inside the centered 60% square, with at least a quarter diameter of
  clearance to a circular crop.

Measured results for this version:

| Check                        | Result                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Largest PNG                  | 36.2 KB (organization banner); social previews 25.1–34.6 KB                                                                                                                                 |
| Primary text contrast        | 18.92:1 on Stone-50; 16.74:1 on Stone-900; lockups 16.74–19.76:1                                                                                                                            |
| Secondary text contrast      | 7.30:1 Stone-600 on Stone-50; 6.93:1 Stone-400 on Stone-900                                                                                                                                 |
| Mark-to-text clear space     | Banners 69.5 px (46.9 required); social 79.2 px (56.3 required); lockups 22.1 units (15)                                                                                                    |
| Title size at preview widths | 25 px at 320 px social; 18.9 px headline and 22.5 px titles at 360 px README                                                                                                                |
| Avatar circular-crop margin  | 121 px from the circle to the crop edge (67.5 required)                                                                                                                                     |
| Browser rendering            | Chromium and WebKit renders of every SVG export match its PNG: mean difference under 0.3 of 255 levels, and at most 0.11% of pixels differ by more than 32 levels, all on antialiased edges |
