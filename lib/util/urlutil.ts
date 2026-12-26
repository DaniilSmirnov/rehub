import url from 'url'
export const addParams = function(originalUrl: string, params: Record<string, string | string[] | undefined>) {
    let parsed = url.parse(originalUrl, true)
    parsed.search = null
    for (const [key, value] of Object.entries(params)) {
        parsed.query[key] = value
    }
    return url.format(parsed)
}
export const removeParam = function(originalUrl: string, param: string|number) {
    let parsed = url.parse(originalUrl, true)
    parsed.search = null
    delete parsed.query[param]
    return url.format(parsed)
}

/*
 * The login token goes to the app in the URL fragment: a browser never sends the fragment to
 * a server, so the token stays out of access logs, proxies and Referer headers. The UI routes
 * by the fragment, so the token is the query of its start page: #/?jwt=...
 */
export const tokenFragment = (jwt: string) => `#/?${new URLSearchParams({jwt}).toString()}`

export const withTokenFragment = function(originalUrl: string, jwt: string) {
    const parsed = new URL(originalUrl)
    parsed.hash = ''
    return parsed.toString() + tokenFragment(jwt)
}
