import cn from 'classnames'

export type GlassVariant = 'regular' | 'clear'

export type GlassOptions = {
  /** `regular` for anything with text, `clear` only over media such as a device screen */
  variant?: GlassVariant
  pill?: boolean
}

/**
 * The class names of Liquid Glass (styles/design-system/glass.css), for a VKUI component.
 * Glass is for the navigation layer only: bars, menus, popovers, sheets. Content uses `sectionClassName`.
 */
export const glassClassName = ({ variant = 'regular', pill = false }: GlassOptions = {}): string =>
  cn({
    dsGlass: variant === 'regular',
    dsGlassClear: variant === 'clear',
    dsGlassPill: pill,
  })

/** The class names of a solid grouped section of the content layer (styles/design-system/content.css) */
export const sectionClassName = ({ interactive = false }: { interactive?: boolean } = {}): string =>
  cn('dsSection', { dsSectionInteractive: interactive })
