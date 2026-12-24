import { useEffect } from 'react'

import type { RefObject } from 'react'

// Not `instanceof Node`: a node of a picture-in-picture window belongs to that window's realm
const isNode = (target: EventTarget | undefined): target is Node => target !== undefined && 'nodeType' in target

export const useClickOutside = <T extends HTMLElement = HTMLElement>(ref: RefObject<T>, cb: () => void): void => {
  useEffect(() => {
    const onClickOutside = (event: MouseEvent): void => {
      const target = event.composedPath()[0]

      if (ref.current && isNode(target) && !ref.current.contains(target)) {
        cb()
      }
    }

    const ownerDocument = ref.current?.ownerDocument || document

    ownerDocument.addEventListener('click', onClickOutside)

    return (): void => ownerDocument.removeEventListener('click', onClickOutside)
  }, [cb])
}
