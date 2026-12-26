// Sums up which operations of the OpenAPI spec the run called and with which answers.
//
// An operation is covered when every response it documents was seen: each explicit code
// (200, 201, 409...) and, for "default", some code the operation does not list (an error).
// With API_COVERAGE_STRICT=1 the run fails unless everything is covered: CI runs it so, a run
// of a few files does not.
import {existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import type {FullResult, Reporter} from '@playwright/test/reporter'
import {coverageDir, type CoverageHit} from '../helpers/coverage.ts'
import {operationKey, specOperations} from '../helpers/operations.ts'

interface OperationCoverage {
    operation: string
    operationId: string
    seen: number[]
    missing: string[]
}

export function computeCoverage(hits: CoverageHit[]) {
    const seen = new Map<string, Set<number>>()
    for (const hit of hits) {
        const key = operationKey(hit.method, hit.path)
        seen.set(key, (seen.get(key) ?? new Set()).add(hit.status))
    }
    const operations: OperationCoverage[] = specOperations.map(operation => {
        const key = operationKey(operation.method, operation.path)
        const statuses = [...(seen.get(key) ?? [])].sort()
        const explicit = operation.responses.filter(code => code !== 'default').map(Number)
        const missing = operation.responses.filter(code => code === 'default'
            ? !statuses.some(status => !explicit.includes(status))
            : !statuses.includes(Number(code)))
        return {operation: key, operationId: operation.operationId, seen: statuses, missing}
    })
    const responses = specOperations.reduce((sum, operation) => sum + operation.responses.length, 0)
    const missingResponses = operations.reduce((sum, operation) => sum + operation.missing.length, 0)
    return {
        operations,
        calledOperations: operations.filter(operation => operation.seen.length).length,
        coveredOperations: operations.filter(operation => !operation.missing.length).length,
        responses,
        coveredResponses: responses - missingResponses,
    }
}

const percent = (part: number, whole: number) => `${(100 * part / whole).toFixed(1)}%`

export default class CoverageReporter implements Reporter {
    onBegin() {
        rmSync(coverageDir, {recursive: true, force: true})
    }

    printsToStdio() {
        return false
    }

    async onEnd(result: FullResult) {
        const hits: CoverageHit[] = existsSync(coverageDir)
            ? readdirSync(coverageDir).filter(name => name.endsWith('.jsonl')).flatMap(name =>
                readFileSync(join(coverageDir, name), 'utf8').split('\n').filter(Boolean)
                    .map(line => JSON.parse(line) as CoverageHit))
            : []
        const coverage = computeCoverage(hits)
        const total = coverage.operations.length
        const incomplete = coverage.operations.filter(operation => operation.missing.length)

        const lines = [
            `API coverage: operations called ${coverage.calledOperations}/${total} (${percent(coverage.calledOperations, total)}), ` +
            `fully covered ${coverage.coveredOperations}/${total} (${percent(coverage.coveredOperations, total)}), ` +
            `responses ${coverage.coveredResponses}/${coverage.responses} (${percent(coverage.coveredResponses, coverage.responses)})`,
            ...incomplete.map(operation =>
                `  ${operation.operation} (${operation.operationId}): missing ${operation.missing.join(', ')}` +
                (operation.seen.length ? `; seen ${operation.seen.join(', ')}` : '; never called')),
        ]
        console.log(`\n${lines.join('\n')}\n`)
        mkdirSync(coverageDir, {recursive: true})
        writeFileSync(join(coverageDir, 'report.json'), JSON.stringify(coverage, null, 2) + '\n')

        if (process.env.API_COVERAGE_STRICT === '1' && incomplete.length && result.status === 'passed') {
            console.log('API_COVERAGE_STRICT=1: every documented response of every operation must be covered')
            return {status: 'failed' as const}
        }
    }
}
