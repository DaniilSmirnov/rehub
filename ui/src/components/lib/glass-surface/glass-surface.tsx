import cn from 'classnames'

import { glassClassName } from './glass-class-name'

import type { ReactNode } from 'react'
import type { GlassOptions } from './glass-class-name'

type GlassSurfaceProps = GlassOptions & {
  as?: 'div' | 'section' | 'header' | 'nav' | 'aside' | 'article'
  className?: string
  children?: ReactNode
}

/** A surface of the liquid glass material. Use `subtle` for a surface that already sits on glass */
export const GlassSurface = ({ as = 'div', className, children, ...options }: GlassSurfaceProps) => {
  const Tag = as

  return <Tag className={cn(glassClassName(options), className)}>{children}</Tag>
}
