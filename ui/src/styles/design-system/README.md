# reHub design system: liquid glass

The UI is built from one material: translucent glass that floats over a soft colour backdrop,
picks up the colour behind it, and catches light on its rim. This folder holds the whole system;
components only consume it.

| File | What it holds |
| --- | --- |
| `tokens.css` | Every value: radii, spacing, motion, accent and status colours, glass tints, rims, shadows, backdrop colours. Light and dark |
| `vkui-theme.css` | VKUI's public tokens mapped onto ours, so every VKUI component follows the material |
| `backdrop.css` | The fixed colour fields behind the page. Glass with nothing behind it reads as grey |
| `glass.css` | The material as utility classes, with fallbacks |

`index.css` imports them in order and is imported from `src/styles/index.css`.

## The material

| Class | `variant` | Use for |
| --- | --- | --- |
| `dsGlass` | `regular` | Panels, cards and bars that sit on the backdrop: the header, the device list, the settings panel |
| `dsGlassStrong` | `strong` | Layers that float over content: modals, popovers, menus |
| `dsGlassSubtle` | `subtle` | A surface that already sits on glass, such as a card inside a panel. It has no blur of its own |
| `dsGlassInteractive` | `interactive` | Adds hover and press feedback to a surface that is a control |
| `dsGlassPill` | `pill` | Fully rounded ends: the header, chips |

In React, use `GlassSurface` for a new element, or `glassClassName()` for a VKUI component:

```tsx
import { GlassSurface, glassClassName } from '@/components/lib/glass-surface'

<GlassSurface as='section' variant='regular'>…</GlassSurface>
<Group className={glassClassName()}>…</Group>
<ModalCard className={glassClassName({ variant: 'strong' })}>…</ModalCard>
```

## Rules

1. **No glass on glass.** Blur inside blur turns into mud and costs GPU time. Inside a glass surface use `subtle`, or the inset fill `--ds-surface-inset`.
2. **No hard-coded values.** A colour, radius, blur, shadow or duration comes from a `--ds-*` token. VKUI colours come through `vkui-theme.css`, so `var(--vkui--color_text_primary)` and the like stay fine.
3. **Content that must be opaque stays opaque.** An inspector tree, a code block or a device screen uses `--ds-surface-opaque`, not a glass tint. `--vkui--color_background` is transparent now, so it is never a fill for such content.
4. **Tokens follow the theme.** Theme-dependent tokens are declared on `.vkui--vkCom--light` and `.vkui--vkCom--dark`, because VKUI repeats those classes on its portals.
5. **Accessibility first.** `glass.css` falls back to solid surfaces when the browser has no `backdrop-filter`, under `prefers-reduced-transparency` and under `prefers-contrast: more`, and drops motion under `prefers-reduced-motion`.

## Tokens at a glance

- Radii: `--ds-radius-xs` 8, `s` 12, `m` 16, `l` 22, `xl` 28, `pill`.
- Spacing: `--ds-space-2xs` 4, `xs` 6, `s` 10, `m` 16, `l` 24, `xl` 32.
- Accent: `--ds-color-accent`, `-hover`, `-tint`, `-glow`. Brand orange: `--ds-color-brand`.
- Status: `--ds-color-positive`, `-negative`, `-warning`, `-info`.
- Glass: `--ds-glass-tint-subtle` < `--ds-glass-tint` < `--ds-glass-tint-strong`, `--ds-glass-blur`, `--ds-glass-blur-strong`, rims `--ds-glass-rim-*`, `--ds-glass-shadow`, `--ds-glass-shadow-raised`.
- Fills on glass: `--ds-surface-inset`, `--ds-surface-inset-hover`, `--ds-surface-opaque`, `--ds-separator`.
- Layout: `--ds-header-gap`, `--ds-header-offset` (space the floating header takes), `--ds-marquee-offset`.
- Motion: `--ds-ease-spring`, `--ds-ease-out`, `--ds-duration-fast`, `--ds-duration-base`.
