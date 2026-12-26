import cn from 'classnames'

export type GlassVariant = 'regular' | 'strong' | 'subtle'

export type GlassOptions = {
  variant?: GlassVariant
  interactive?: boolean
  pill?: boolean
}

/** The class names of the liquid glass material (styles/design-system/glass.css), for a VKUI component */
export const glassClassName = ({ variant = 'regular', interactive = false, pill = false }: GlassOptions = {}): string =>
  cn({
    dsGlass: variant === 'regular',
    dsGlassStrong: variant === 'strong',
    dsGlassSubtle: variant === 'subtle',
    dsGlassInteractive: interactive,
    dsGlassPill: pill,
  })
