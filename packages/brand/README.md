# @nunc/brand

The source of truth for Nunc identity assets, paired appearance tokens,
curated ambient themes, and time-of-day behavior.

## React

```tsx
import { Logo } from "@nunc/brand";
import "@nunc/brand/tokens.css";

<Logo appearance="auto" timeZone={profile.timeZone} at={requestTimestamp} title="Nunc" />;
```

Use a named appearance in static output:

```tsx
<Logo appearance="sunset" variant="lockup" size={48} title="Nunc" />
```

Automatic phase ranges are evaluated in the supplied IANA timezone:

- Dawn: 05:00–08:59.
- Day: 09:00–16:59.
- Sunset: 17:00–20:59.
- Night: 21:00–04:59.

The component defaults to the static `day` appearance. Selecting `auto`
without a timezone throws so that server or build-machine time cannot silently
become product behavior.

When rendering on the server, pass the saved profile timezone and a stable
timestamp to avoid a hydration boundary changing between renders.

## Appearance

```tsx
import {
  defaultAppearancePreferences,
  normalizeAppearancePreferences,
  resolveColorMode
} from "@nunc/brand";
```

The appearance contract supports `system`, `light`, and `dark` color modes,
plus `neutral`, `ocean`, `violet`, `aurora`, `ember`, and `time` visual themes.
Use `normalizeAppearancePreferences` at untrusted boundaries. The `time` theme
uses the same saved-timezone phase ranges as the logo; schedule phase changes
with `millisecondsUntilNextLogoPhase`.

Ambient paint is opt-in so public surfaces stay light and neutral:

```tsx
<main
  data-nunc-theme-scope
  data-color-mode={preferences.colorMode}
  data-visual-theme={preferences.visualTheme}
  data-logo-phase={phase}
/>
```

The scope owns only the ambient app canvas. Cards, controls, status colors, and
focus indicators continue to consume semantic tokens.

## Tokens and assets

- TypeScript: `brandTokens` from `@nunc/brand`.
- CSS: `@nunc/brand/tokens.css`.
- JSON: `@nunc/brand/tokens.json`.
- Optimized static SVGs: `@nunc/brand/assets/<filename>`.
- Editable master: `assets/masters/nunc-brand-master.svg`.

Static metadata uses an explicit asset. The favicon is deliberately the `day`
variant and the social template is deliberately the `sunset` variant.
Installable app icons use `nunc-app-icon-day.svg`; maskable exports use the
Stone-50-backed `nunc-app-icon-maskable-day.svg` so the complete mark remains
inside platform safe zones.
