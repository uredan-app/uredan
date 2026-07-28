# @nunc/brand

The source of truth for Nunc identity assets, neutral product tokens, and
time-of-day logo behavior.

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
