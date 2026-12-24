import syrup from '@devicefarmer/stf-syrup'
import data from './data.js'
export default syrup.serial()
    .dependency(data)
    .define(function(options, data) {
        return {
            has: function(flag: string|number) {
                return data && data.flags && !!data.flags[flag]
            },
            get: function(flag: string|number, defaultValue: unknown) {
                return data && data.flags && typeof data.flags[flag] !== 'undefined' ?
                    data.flags[flag] :
                    defaultValue
            }
        }
    })
