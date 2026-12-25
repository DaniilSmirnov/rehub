export const debounce = <Args extends unknown[], Context>(
  fn: (this: Context, ...args: Args) => void,
  ms: number
): ((this: Context, ...args: Args) => void) => {
  let timeoutId: ReturnType<typeof setTimeout>

  return function func(this: Context, ...args: Args) {
    clearTimeout(timeoutId)
    timeoutId = setTimeout(() => fn.apply(this, args), ms)
  }
}
