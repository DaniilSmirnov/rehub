// Every API call the suites make is appended here, one JSON line per response, by the client's
// middleware; reporters/coverage.ts sums the lines up once the run is over.
import {appendFileSync, mkdirSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

export interface CoverageHit {
    method: string
    path: string
    status: number
}

export const coverageDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'coverage')

let file: string | undefined

export function recordHit(hit: CoverageHit) {
    if (!file) {
        mkdirSync(coverageDir, {recursive: true})
        file = join(coverageDir, `hits-${process.pid}.jsonl`)
    }
    appendFileSync(file, JSON.stringify(hit) + '\n')
}
