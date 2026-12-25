import { existsSync } from 'fs';
import { PathLike } from "node:fs";
import { dirname,join,resolve } from 'path';
import { fileURLToPath } from 'url';
import util from 'util';

export function findProjectRoot(startPath: string) {
    let currentPath = startPath

    while (currentPath !== '/') {
        if (existsSync(join(currentPath, 'README.md'))) {
            return currentPath
        }
        currentPath = dirname(currentPath)
    }

    throw new Error('Could not find project root')
}

export const projectRoot = findProjectRoot(dirname(fileURLToPath(import.meta.url)))

export function root(target: string) {
    return resolve(projectRoot, target)
}

export function reactFrontend(target: string) {
    return resolve(projectRoot, 'ui', target)
}

export function vendor(target: string) {
    return resolve(projectRoot, 'vendor', target)
}

export function module(target: string) {
    return resolve(projectRoot, 'node_modules', target)
}

export function match<T extends PathLike>(candidates: T[]) {
    for (let i = 0, l = candidates.length; i < l; ++i) {
        if (existsSync(candidates[i])) {
            return candidates[i]
        }
    }
    return undefined
}

export function requiredMatch<T extends PathLike>(candidates: T[]) {
    let matched = match(candidates)
    if(matched !== undefined) {
        return matched
    }
    else {
        throw new Error(util.format(
            'At least one of these paths should exist: %s'
            , candidates.join(', ')
        ))
    }
}
