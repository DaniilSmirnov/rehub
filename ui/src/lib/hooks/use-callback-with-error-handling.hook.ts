import { useErrorBoundary } from 'react-error-boundary'

export const useCallbackWithErrorHandling = <Args extends unknown[]>(callback: (...args: Args) => void) => {
  const { showBoundary } = useErrorBoundary()

  return (...args: Args): void => {
    try {
      callback(...args)
    } catch (error) {
      showBoundary(error)
    }
  }
}
