import { useEffect } from 'react'

import type { RefObject } from 'react'

export const useClickOutside = <T extends HTMLElement = HTMLElement>(ref: RefObject<T>, cb: () => void): void => {
  useEffect(() => {
    const onClickOutside = (event: MouseEvent): void => {
      const target = event.composedPath()[0]

      if (ref.current && target instanceof Node && !ref.current.contains(target)) {
        cb()
      }
    }

    document.addEventListener('click', onClickOutside)

    return (): void => document.removeEventListener('click', onClickOutside)
  }, [cb])
}
