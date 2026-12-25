import { Transform } from './index.js'

/**
 * Serialized HTML element structure
 */
interface SerializedHTMLElement {
    tagName: string
    attributes: Record<string, string>
    innerHTML: string
}

/**
 * HTML element-like object for type checking
 */
interface HTMLElementLike {
    children: unknown
    innerHTML: string
    tagName: string
    attributes: ArrayLike<{ name: string; value: string }> & Iterable<{ name: string; value: string }>
}

// Cached sandbox document for performance
let sandbox: Document | undefined

/**
 * Get or create sandbox document for safe HTML parsing
 */
const getSandbox = (): Document => {
    return sandbox ??= document.implementation.createHTMLDocument('sandbox')
}

/**
 * Efficiently convert element attributes to plain object
 */
const objectifyAttributes = (element: HTMLElementLike): Record<string, string> => {
    const data: Record<string, string> = {}

    // Use for...of for better performance with NamedNodeMap
    for (const attribute of element.attributes) {
        data[attribute.name] = attribute.value
    }

    return data
}

/**
 * Transform for serializing HTML elements into JSON-compatible format
 * Uses sandboxed document for safe deserialization
 */
const HTMLTransform: Transform = {
    type: 'HTMLElement',

    // Optimized HTML element detection
    shouldTransform: (type: string, obj: unknown): obj is HTMLElementLike => {
        if (typeof obj !== 'object' || obj === null || !('children' in obj) || !obj.children ||
            !('innerHTML' in obj) || typeof obj.innerHTML !== 'string' ||
            !('tagName' in obj) || typeof obj.tagName !== 'string' || !('attributes' in obj)) {return false}
        const attributes = obj.attributes
        if (typeof attributes !== 'object' || attributes === null || !(Symbol.iterator in attributes) ||
            typeof attributes[Symbol.iterator] !== 'function' || !('length' in attributes) ||
            typeof attributes.length !== 'number') {return false}
        for (let index = 0; index < attributes.length; index++) {
            const attribute: unknown = Reflect.get(attributes, index)
            if (typeof attribute !== 'object' || attribute === null || !('name' in attribute) ||
                typeof attribute.name !== 'string' || !('value' in attribute) || typeof attribute.value !== 'string') {
                return false
            }
        }
        return true
    },

    // Serialize HTML element to plain object
    toSerializable: (element: HTMLElementLike): SerializedHTMLElement => {
        return {
            tagName: element.tagName.toLowerCase(),
            attributes: objectifyAttributes(element),
            innerHTML: element.innerHTML
        }
    },

    // Deserialize to actual HTML element using sandbox
    fromSerializable: (data: SerializedHTMLElement): HTMLElement | SerializedHTMLElement => {
        try {
            const element = getSandbox().createElement(data.tagName)
            element.innerHTML = data.innerHTML

            for (const attributeName of Object.keys(data.attributes)) {
                try {
                    element.setAttribute(attributeName, data.attributes[attributeName])
                }
                catch {
                    // no-op
                }
            }

            return element
        }
        catch {
            return data
        }
    }
}

export default HTMLTransform
