import minimatch from 'minimatch'; // TODO: update
import semver from 'semver';
import util from 'util';
import { RequirementType } from '../wire/wire.js';
import { NamedError } from './named-error.js';

export class RequirementMismatchError extends NamedError {
    constructor(name: string) {
        super()
        this.message = util.format('Requirement mismatch for "%s"', name)
}
}

export class AlreadyGroupedError extends NamedError {
    constructor() {
        super()
        this.message = 'Already a member of another group'
}
}

export class NoGroupError extends NamedError {
    constructor() {
        super()
        this.message = 'Not a member of any group'
}
}

interface Requirements {
    name: string
    value: string
    type: RequirementType
}

export const match = async(capabilities: object, requirements: Requirements[]) => {
    return requirements.every((req) => {
        const capability = Reflect.get(capabilities, req.name)
        if (typeof capability !== 'string' || !capability) {
            throw new RequirementMismatchError(req.name)
        }

        switch (req.type) {
        case RequirementType.SEMVER:
            if (!semver.satisfies(capability, req.value)) {
                throw new RequirementMismatchError(req.name)
            }
            break
        case RequirementType.GLOB:
            if (!minimatch(capability, req.value)) {
                throw new RequirementMismatchError(req.name)
            }
            break
        case RequirementType.EXACT:
            if (capability !== req.value) {
                throw new RequirementMismatchError(req.name)
            }
            break
        default:
            throw new RequirementMismatchError(req.name)
        }
        return true
    })
}
