import { Transform } from './transform/index.js'

// Constants
const TRANSFORMED_TYPE_KEY = '@t'
const CIRCULAR_REF_KEY = '@r'
const KEY_REQUIRE_ESCAPING_RE = /^#*@(t|r)$/
const REMAINING_KEY = '__console_feed_remaining__'
const ARRAY_BUFFER_SUPPORTED = typeof ArrayBuffer === 'function'
const MAP_SUPPORTED = typeof Map === 'function'
const SET_SUPPORTED = typeof Set === 'function'
const typedArrayConstructors = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array,
    Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array] as const
type NumericTypedArray = InstanceType<(typeof typedArrayConstructors)[number]>
const errorConstructors: Record<string, ErrorConstructor> = {
    Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError
}

const arrSlice = Array.prototype.slice

interface Serializer {
    serialize(val: unknown): string
    deserialize(val: string): unknown
}

interface CircularCandidateDescriptor {
    parent: object | null
    key: string | number
    refIdx: number
}

interface TransformedObject {
    [TRANSFORMED_TYPE_KEY]: string
    data: unknown
}

interface CircularReference {
    [CIRCULAR_REF_KEY]: number
}

function isTransformedObject(value: object): value is TransformedObject {
    return typeof Reflect.get(value, TRANSFORMED_TYPE_KEY) === 'string' && Object.hasOwn(value, 'data')
}

// Default serializer
const JSONSerializer: Serializer = {
    serialize: (val: unknown): string => JSON.stringify(val),
    deserialize: (val: string): unknown => JSON.parse(val)
}

class EncodingTransformer {
    private readonly references: unknown
    private readonly transforms: Transform[]
    private readonly transformsMap: Map<unknown, Transform> | undefined
    private readonly circularCandidates: unknown[] = []
    private readonly circularCandidatesDescrs: CircularCandidateDescriptor[] = []
    private circularRefCount: number = 0
    private readonly limit: number

    constructor(val: unknown, transforms: Transform[], limit?: number) {
        this.references = val
        this.transforms = transforms
        this.transformsMap = this._makeTransformsMap()
        this.limit = limit ?? Infinity
    }

    private static _createRefMark(idx: number): CircularReference {
        return {[CIRCULAR_REF_KEY]: idx}
    }

    private _createCircularCandidate(val: unknown, parent: object | null, key: string | number): void {
        this.circularCandidates.push(val)
        this.circularCandidatesDescrs.push({parent, key, refIdx: -1})
    }

    private _applyTransform(val: unknown, parent: object | null, key: string | number, transform: Transform): TransformedObject {
        const serializableVal = transform.toSerializable(val)

        if (typeof serializableVal === 'object' && serializableVal !== null) {
            this._createCircularCandidate(val, parent, key)
        }

        return {[TRANSFORMED_TYPE_KEY]: transform.type, data: this._handleValue(() => serializableVal, parent, key)}
    }

    private _handleArray = (arr: unknown[]): unknown[] => {
        const result: unknown[] = []
        const arrayLimit = Math.min(arr.length, this.limit)
        const remaining = arr.length - arrayLimit

        for (let i = 0; i < arrayLimit; i++) {
            result[i] = this._handleValue(() => arr[i], result, i)
        }

        if (remaining > 0) {result[arrayLimit] = REMAINING_KEY + remaining}

        return result
    }

    private _handlePlainObject(obj: object): Record<string, unknown> {
        const result: Record<string, unknown> = Object.create(null)
        let counter = 0
        let total = 0

        for (const key in obj) {
            if (Reflect.has(obj, key)) {
                if (counter >= this.limit) {
                    total++
                    continue
                }

                const resultKey = KEY_REQUIRE_ESCAPING_RE.test(key) ? '#' + key : key
                result[resultKey] = this._handleValue(() => Reflect.get(obj, key), result, resultKey)
                counter++
                total++
            }
        }

        const remaining = total - counter
        const name = obj == null ? undefined : Object.getPrototypeOf(obj)?.constructor?.name

        if (name && name !== 'Object') {
            Reflect.set(result, 'constructor', {name})
        }

        if (remaining) {
            result[REMAINING_KEY] = remaining
        }

        return result
    }

    private _handleObject(obj: object, parent: object | null, key: string | number): unknown {
        this._createCircularCandidate(obj, parent, key)
        return Array.isArray(obj) ? this._handleArray(obj) : this._handlePlainObject(obj)
    }

    private _ensureCircularReference(obj: unknown): CircularReference | null {
        const circularCandidateIdx = this.circularCandidates.indexOf(obj)

        if (circularCandidateIdx > -1) {
            const descr = this.circularCandidatesDescrs[circularCandidateIdx]

            if (descr.refIdx === -1) {
                descr.refIdx = descr.parent ? ++this.circularRefCount : 0
            }

            return EncodingTransformer._createRefMark(descr.refIdx)
        }

        return null
    }

    private _handleValue(getVal: () => unknown, parent: object | null, key: string | number): unknown {
        try {
            const val = getVal()
            const type = typeof val

            if (typeof val === 'object' && val !== null) {
                const refMark = this._ensureCircularReference(val)
                if (refMark) {
                    return refMark
                }
            }

            const transform = this._findTransform(type, val)
            if (transform) {
                return this._applyTransform(val, parent, key, transform)
            }

            if (typeof val === 'object' && val !== null) {
                return this._handleObject(val, parent, key)
            }

            return val
        }
        catch (e) {
            try {
                return this._handleValue(() => (e instanceof Error ? e : new Error(String(e))), parent, key)
            }
            catch {
                return null
            }
        }
    }

    private _makeTransformsMap(): Map<unknown, Transform> | undefined {
        if (!MAP_SUPPORTED) {
            return undefined
        }

        const map = new Map<unknown, Transform>()
        this.transforms.forEach(transform => {
            if (transform.lookup) {
                map.set(transform.lookup, transform)
            }
        })

        return map
    }

    private _findTransform(type: string, val: unknown): Transform | undefined {
        if (MAP_SUPPORTED && this.transformsMap) {
            if (val?.constructor) {
                const transform = this.transformsMap.get(val.constructor)
                if (transform?.shouldTransform(type, val)) {
                    return transform
                }
            }
        }

        for (const transform of this.transforms) {
            if (transform.shouldTransform(type, val)) {
                return transform
            }
        }

        return undefined
    }

    transform(): unknown[] {
        const references = [this._handleValue(() => this.references, null, 0)]

        for (const descr of this.circularCandidatesDescrs) {
            if (descr.refIdx > 0) {
                if (!descr.parent) {throw new Error('Missing circular reference parent')}
                references[descr.refIdx] = Reflect.get(descr.parent, descr.key)
                if (descr.parent) {Reflect.set(descr.parent, descr.key, EncodingTransformer._createRefMark(descr.refIdx))}
            }
        }

        return references
    }
}

class DecodingTransformer {
    private readonly activeTransformsStack: unknown[] = []
    private readonly visitedRefs: Record<number, boolean> = Object.create(null)
    private readonly references: unknown[]
    private readonly transformMap: Record<string, Transform>

    constructor(references: unknown[], transformsMap: Record<string, Transform>) {
        this.references = references
        this.transformMap = transformsMap
    }

    private _handlePlainObject(obj: object): void {
        const unescaped: Record<string, unknown> = Object.create(null)

        if ('constructor' in obj) {
            if (!obj.constructor || typeof Reflect.get(obj.constructor, 'name') !== 'string') {

                Reflect.set(obj, 'constructor', {name: 'Object'})
            }
        }

        for (const key in obj) {
            if (Object.hasOwn(obj, key)) {
                this._handleValue(Reflect.get(obj, key), obj, key)

                if (KEY_REQUIRE_ESCAPING_RE.test(key)) {
                    // NOTE: use intermediate object to avoid unescaped and escaped keys interference
                    // E.g. unescaped "##@t" will be "#@t" which can overwrite escaped "#@t".
                    unescaped[key.substring(1)] = Reflect.get(obj, key)
                    Reflect.deleteProperty(obj, key)
                }
            }
        }

        for (const unescapedKey in unescaped) {
            Reflect.set(obj, unescapedKey, unescaped[unescapedKey])
        }
    }

    private _handleTransformedObject(obj: TransformedObject, parent: object | null, key: string | number): void {
        const transformType = obj[TRANSFORMED_TYPE_KEY]
        const transform = this.transformMap[transformType]

        if (!transform) {
            throw new Error(`Can't find transform for "${transformType}" type.`)
        }

        let shell: Map<unknown, unknown> | Set<unknown> | null = null
        if (transformType === '[[Map]]') {shell = new Map()}
        else if (transformType === '[[Set]]') {shell = new Set()}
        if (shell) {
            this.references.forEach((reference, index) => {
                if (reference === obj) {this.references[index] = shell}
            })
        }
        this.activeTransformsStack.push(obj)
        this._handleValue(obj.data, obj, 'data')
        this.activeTransformsStack.pop()
        if (!parent) {throw new Error('Missing transformed value parent')}
        const decoded = transform.fromSerializable(obj.data)
        if (shell instanceof Map && decoded instanceof Map) {
            decoded.forEach((value, mapKey) => shell.set(mapKey, value))
        }
        else if (shell instanceof Set && decoded instanceof Set) {
            decoded.forEach(value => shell.add(value))
        }
        Reflect.set(parent, key, shell ?? decoded)
    }

    private _handleCircularSelfRefDuringTransform(refIdx: number, parent: object | null, key: string | number): void {
        // NOTE: we've hit a hard case: object reference itself during transformation.
        // We can't dereference it since we don't have resulting object yet. And we'll
        // not be able to restore reference lately because we will need to traverse
        // transformed object again and reference might be unreachable or new object contain
        // new circular references. As a workaround we create getter, so once transformation
        // complete, dereferenced property will point to correct transformed object.
        const references = this.references

        if (!parent) {throw new Error('Missing circular reference parent')}
        let cached: unknown
        let resolved = false
        Object.defineProperty(parent, key, {
            configurable: true,
            enumerable: true,
            get() {
                if (!resolved) {cached = references[refIdx]; resolved = true}
                return cached
            },
            set(value: unknown) {cached = value; resolved = true}
        })
    }

    private _handleCircularRef(refIdx: number, parent: object | null, key: string | number): void {
        if (this.activeTransformsStack.includes(this.references[refIdx])) {
            this._handleCircularSelfRefDuringTransform(refIdx, parent, key)
        }
        else {
            if (!this.visitedRefs[refIdx]) {
                this.visitedRefs[refIdx] = true
                this._handleValue(this.references[refIdx], this.references, refIdx)
            }
            if (!parent) {throw new Error('Missing circular reference parent')}
            Reflect.set(parent, key, this.references[refIdx])
        }
    }

    private _handleValue(val: unknown, parent: object | null, key: string | number): void {
        if (typeof val !== 'object' || val === null) {
            return
        }

        const refIdx: unknown = Reflect.get(val, CIRCULAR_REF_KEY)

        if (typeof refIdx === 'number' && Number.isInteger(refIdx) && refIdx >= 0 && refIdx < this.references.length) {
            this._handleCircularRef(refIdx, parent, key)
        }
        else if (isTransformedObject(val)) {
            this._handleTransformedObject(val, parent, key)
        }
        else if (Array.isArray(val)) {
            for (let i = 0; i < val.length; i++) {
                this._handleValue(val[i], val, i)
            }
        }
        else {
            this._handlePlainObject(val)
        }
    }

    transform(): unknown {
        this.visitedRefs[0] = true
        this._handleValue(this.references[0], this.references, 0)
        return this.references[0]
    }
}

// Built-in transforms with optimized implementations
const builtInTransforms: Transform[] = [
    {
        type: '[[NaN]]',
        shouldTransform: (type: string, val: unknown): boolean => typeof val === 'number' && Number.isNaN(val),
        toSerializable: (): string => '',
        fromSerializable: (): number => NaN
    },
    {
        type: '[[undefined]]',
        shouldTransform: (type: string): boolean => type === 'undefined',
        toSerializable: (): string => '',
        fromSerializable: (): undefined => undefined
    },
    {
        type: '[[Date]]',
        lookup: Date,
        shouldTransform: (type: string, val: unknown): boolean => val instanceof Date,
        toSerializable: (date: Date): number => date.getTime(),
        fromSerializable: (val: number): Date => {
            const date = new Date()
            date.setTime(val)
            return date
        }
    },
    {
        type: '[[RegExp]]',
        lookup: RegExp,
        shouldTransform: (type: string, val: unknown): boolean => val instanceof RegExp,
        toSerializable: (re: RegExp): { src: string; flags: string } => {
            const result = {
                src: re.source,
                flags: ''
            }

            if (re.global) {
                result.flags += 'g'
            }
            if (re.ignoreCase) {
                result.flags += 'i'
            }
            if (re.multiline) {
                result.flags += 'm'
            }

            return result
        },
        fromSerializable: (val: { src: string; flags: string }): RegExp => new RegExp(val.src, val.flags)
    },
    {
        type: '[[Error]]',
        lookup: Error,
        shouldTransform: (type: string, val: unknown): boolean => val instanceof Error,
        toSerializable: (err: Error): { name: string; message: string; stack?: string } => {
            if (!err.stack) {
                Error.captureStackTrace?.(err)
            }

            return {
                name: err.name,
                message: err.message,
                stack: err.stack
            }
        },
        fromSerializable: (val: { name: string; message: string; stack?: string }): Error => {
            const Ctor = errorConstructors[val.name] ?? Error
            const err = new Ctor(val.message)
            err.stack = val.stack
            return err
        }
    },
    {
        type: '[[ArrayBuffer]]',
        lookup: ARRAY_BUFFER_SUPPORTED && ArrayBuffer,
        shouldTransform: (type: string, val: unknown): boolean => ARRAY_BUFFER_SUPPORTED && val instanceof ArrayBuffer,
        toSerializable: (buffer: ArrayBuffer): number[] => {
            const view = new Int8Array(buffer)
            return arrSlice.call(view)
        },
        fromSerializable: (val: number[]): ArrayBuffer | number[] => {
            if (ARRAY_BUFFER_SUPPORTED) {
                const buffer = new ArrayBuffer(val.length)
                const view = new Int8Array(buffer)
                view.set(val)
                return buffer
            }
            return val
        }
    },
    {
        type: '[[TypedArray]]',
        shouldTransform: (type: string, val: unknown): boolean => {
            if (ARRAY_BUFFER_SUPPORTED) {
                return ArrayBuffer.isView(val) && !(val instanceof DataView)
            }


            return false
        },
        toSerializable: (arr: NumericTypedArray): { ctorName: string; arr: number[] } => ({
            ctorName: arr.constructor.name,
            arr: Array.from(arr)
        }),
        fromSerializable: (val: { ctorName: string; arr: number[] }): NumericTypedArray | number[] => {
            const Ctor = typedArrayConstructors.find(ctor => ctor.name === val.ctorName)
            return Ctor ? new Ctor(val.arr) : val.arr
        }
    },
    {
        type: '[[Map]]',
        lookup: MAP_SUPPORTED && Map,
        shouldTransform: (type: string, val: unknown): boolean => MAP_SUPPORTED && val instanceof Map,
        toSerializable: (map: Map<unknown, unknown>): unknown[] => {
            const flattenedKVArr: unknown[] = []
            map.forEach((val, key) => {
                flattenedKVArr.push(key, val)
            })
            return flattenedKVArr
        },
        fromSerializable: (val: unknown[]): Map<unknown, unknown> | unknown[][] => {
            if (MAP_SUPPORTED) {
                // NOTE: new Map(iterable) is not supported by all browsers
                const map = new Map()
                for (let i = 0; i < val.length; i += 2) {
                    map.set(val[i], val[i + 1])
                }
                return map
            }

            const kvArr: unknown[][] = []
            for (let j = 0; j < val.length; j += 2) {
                kvArr.push([val[j], val[j + 1]])
            }
            return kvArr
        }
    },
    {
        type: '[[Set]]',
        lookup: SET_SUPPORTED && Set,
        shouldTransform: (type: string, val: unknown): boolean => SET_SUPPORTED && val instanceof Set,
        toSerializable: (set: Set<unknown>): unknown[] => {
            const arr: unknown[] = []
            set.forEach(val => arr.push(val))
            return arr
        },
        fromSerializable: (val: unknown[]): Set<unknown> | unknown[] => {
            if (SET_SUPPORTED) {
                // NOTE: new Set(iterable) is not supported by all browsers
                const set = new Set()
                for (const item of val) {
                    set.add(item)
                }
                return set
            }
            return val
        }
    }
]

class Replicator {
    private readonly transforms: Transform[] = []
    private readonly transformsMap: Record<string, Transform> = Object.create(null)
    private readonly serializer: Serializer

    constructor(serializer?: Serializer) {
        this.serializer = serializer || JSONSerializer
        this.addTransforms(builtInTransforms)
    }

    addTransforms(transforms: Transform | Transform[]): this {
        const transformsArray = Array.isArray(transforms) ? transforms : [transforms]

        for (const transform of transformsArray) {
            if (this.transformsMap[transform.type]) {
                throw new Error(`Transform with type "${transform.type}" was already added.`)
            }

            this.transforms.push(transform)
            this.transformsMap[transform.type] = transform
        }

        return this
    }

    removeTransforms(transforms: Transform | Transform[]): this {
        const transformsArray = Array.isArray(transforms) ? transforms : [transforms]

        for (const transform of transformsArray) {
            const idx = this.transforms.indexOf(transform)

            if (idx > -1) {
                this.transforms.splice(idx, 1)
            }

            delete this.transformsMap[transform.type]
        }

        return this
    }

    encode(val: unknown, limit?: number): string {
        const transformer = new EncodingTransformer(val, this.transforms, limit)
        const references = transformer.transform()
        return this.serializer.serialize(references)
    }

    decode(val: string): unknown {
        const references = this.serializer.deserialize(val)
        if (!Array.isArray(references)) {throw new TypeError('Replicator references must be an array')}
        const transformer = new DecodingTransformer(references, this.transformsMap)
        return transformer.transform()
    }
}

export default Replicator
