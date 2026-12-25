import type { ArgumentsCamelCase,Argv } from 'yargs'

export type CommandArguments<Builder extends (...args: never[]) => unknown> = ArgumentsCamelCase<
    ReturnType<Builder> extends Argv<infer Options> ? Options : never
>
