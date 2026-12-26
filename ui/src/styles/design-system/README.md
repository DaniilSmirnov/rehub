# reHub design system

Built after Apple's Liquid Glass guidelines
([HIG: Materials](https://developer.apple.com/design/human-interface-guidelines/materials),
[Adopting Liquid Glass](https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass)).
This folder holds the whole system; components only consume it.

## Two layers

| Layer      | What is in it                                                         | Material                                         |
| ---------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| Navigation | The sidebar (a tab bar on a phone), toolbars, menus, popovers, modals | Liquid Glass, floating above the content         |
| Content    | Tables, device cards, settings groups, forms, statistics              | Solid grouped sections on the grouped background |

Glass never goes on content, glass never sits on glass, and it is used sparingly.

## Files

| File             | What it holds                                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| `tokens.css`     | Every value: type, radii, spacing, motion, system colours, labels, fills, grouped backgrounds, glass. Light and dark |
| `vkui-theme.css` | VKUI's public tokens mapped onto ours, so every VKUI component follows the system                                    |
| `backdrop.css`   | The grouped app background with a faint ambient tint                                                                 |
| `content.css`    | The content layer: `dsSection`, `dsSectionInteractive`, `dsLargeTitle`, `dsSectionHeader`                            |
| `glass.css`      | Liquid Glass: `dsGlass`, `dsGlassClear`, `dsGlassPill`, `dsGlassSelection`, `dsScrollEdge`, with fallbacks           |

`index.css` imports them in order and is imported from `src/styles/index.css`.

## Use

```tsx
import { GlassSurface, glassClassName, sectionClassName } from '@/components/lib/glass-surface'

<GlassSurface as='nav' pill>…</GlassSurface>          // a bar of the navigation layer
<Button className={glassClassName({ pill: true })} /> // a glass control in a toolbar
<article className={sectionClassName()}>…</article>   // a content section
```

- `regular` glass is for anything with text. `clear` only over media, such as a device screen.
- A toolbar that content scrolls under gets `dsScrollEdge`, so the content fades out beneath it.
- The selected item on glass (the current page, a segment) gets `dsGlassSelection`.

## Rules

1. **Concentric corners.** An inner radius is the outer one minus the padding between them:
   `calc(var(--ds-radius-section) - var(--ds-space-s))`.
2. **Capsule controls.** Buttons, fields and segments take `--ds-radius-control` through VKUI.
3. **System colours and labels.** Use `--ds-color-*`, `--ds-label*`, `--ds-fill*`, `--ds-separator`; colour only what matters, such as the primary action.
4. **Title case headers.** Section headers and captions are not set in capitals.
5. **No hard-coded values.** A colour, radius, blur, shadow or duration comes from a `--ds-*` token.
6. **Tokens follow the theme.** Theme-dependent tokens are declared on `.vkui--vkCom--light` and `.vkui--vkCom--dark`, because VKUI repeats those classes on its portals.
7. **Accessibility.** Glass falls back to solid bars without `backdrop-filter`, under `prefers-reduced-transparency` and `prefers-contrast: more`; motion stops under `prefers-reduced-motion`.

## Layout

- Wide screen: a floating glass sidebar (`--ds-sidebar-width`) inset by `--ds-edge-gap`.
- Up to 1100px: the sidebar becomes an icon rail (`--ds-rail-width`).
- Up to 767px: a floating tab bar at the bottom (`--ds-tab-bar-height`).
- Pages open with a large title (`dsLargeTitle`). The devices page has a sticky glass toolbar
  (search, table or cards, Customize) and shows the list as a table or as cards.
- Settings list their sections in a vertical menu beside the content; a scrolling row on a phone.
