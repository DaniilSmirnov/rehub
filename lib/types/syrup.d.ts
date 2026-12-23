declare module '@devicefarmer/stf-syrup' {
    import Bluebird from 'bluebird'
    type extractDesRet<T> = T extends {readonly __result: infer R} ? R : never;
    type extractBluebirdReturnR<RetT> = RetT extends Bluebird<infer RetX>
        ? RetX
        : RetT extends Promise<infer RetX> ? RetX : RetT;
    export class SyrupI<
        OptionsT extends object = import('./device-options.js').DeviceOptions,
        DepsT extends unknown[] = [],
        RetT = unknown | void,
        DepsRetsT extends (unknown | void)[] = [] // TODO: maybe we can extract DepsRetsT somehow?
    > {
        readonly __result: RetT;
        body: ((options: OptionsT, ...deps: DepsRetsT) => RetT | PromiseLike<RetT>) | null;
        constructor(options: OptionsT | null);
        define<
            BodyT extends (options: OptionsT, ...deps: DepsRetsT) => unknown
        >(
            body: BodyT
        ): SyrupI<
            OptionsT,
            DepsT,
            extractBluebirdReturnR<ReturnType<typeof body>>,
            DepsRetsT
        >;
        dependency<DepT extends {readonly __result: unknown}>(
            dep: DepT
        ): SyrupI<
            OptionsT,
            [...DepsT, DepT],
            RetT,
            [...DepsRetsT, extractDesRet<DepT>]
        >;
        consume<NewOptionsT extends OptionsT>(
            overrides: NewOptionsT
        ): Bluebird<RetT>;
        /**
         * Run the body directly with the given dependency results, skipping
         * dependency resolution: `overrides` is merged over the default options.
         * Used by tests, which pass stand-ins for the dependencies.
         */
        invoke(overrides?: Partial<OptionsT>, ...deps: unknown[]): RetT | Promise<RetT>;
    }
    export type ParallelSyrup = <OptionsT extends object = import('./device-options.js').DeviceOptions>(
        options?: OptionsT
    ) => SyrupI<OptionsT>;
    export namespace ParallelSyrup {
        const Syrup: SyrupI
    }

    export type SerialSyrup = ParallelSyrup;
    export namespace SerialSyrup {
        const Syrup: SyrupI
    }

    export type Syrup = ParallelSyrup;
    export namespace Syrup {
        const serial: SerialSyrup
    }

    export default Syrup
}
