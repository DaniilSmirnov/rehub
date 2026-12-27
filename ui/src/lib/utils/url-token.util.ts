type UrlParts = Pick<Location, 'pathname' | 'search' | 'hash'>

// The query of the route in the fragment: the UI routes by it (#/path?a=b)
const hashQuery = (hash: string): string => (hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '')

// A query string without the token, with its leading ? when anything is left
const withoutToken = (query: string): string => {
  const params = new URLSearchParams(query)
  params.delete('jwt')
  const rest = params.toString()

  return rest ? `?${rest}` : ''
}

/* The login token in the URL: the logins put it in the fragment (#/?jwt=), which the browser
   never sends to a server; a page embedding the app may still pass ?jwt= */
export const tokenFromUrl = ({ search, hash }: UrlParts): string | null =>
  new URLSearchParams(hashQuery(hash)).get('jwt') ?? new URLSearchParams(search).get('jwt')

// The URL as it was, without the token
export const urlWithoutToken = ({ pathname, search, hash }: UrlParts): string => {
  const route = hash.includes('?') ? hash.slice(0, hash.indexOf('?')) + withoutToken(hashQuery(hash)) : hash

  return pathname + withoutToken(search.slice(1)) + route
}
