// SPDX-License-Identifier: Apache-2.0
// Made by build.sh from rust/. Do not edit.
/* tslint:disable */
/* eslint-disable */

export class Handshake {
    free(): void;
    [Symbol.dispose](): void;
    into_transport(): Transport;
    constructor(initiator: boolean, psk: Uint8Array | number[], prologue: Uint8Array | number[]);
    read(message: Uint8Array | number[]): Uint8Array;
    write(payload: Uint8Array | number[]): Uint8Array;
}

export class Transport {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    read(message: Uint8Array | number[]): Uint8Array;
    write(payload: Uint8Array | number[]): Uint8Array;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_handshake_free: (a: number, b: number) => void;
    readonly __wbg_transport_free: (a: number, b: number) => void;
    readonly handshake_into_transport: (a: number, b: number) => void;
    readonly handshake_new: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly handshake_read: (a: number, b: number, c: number, d: number) => void;
    readonly handshake_write: (a: number, b: number, c: number, d: number) => void;
    readonly transport_read: (a: number, b: number, c: number, d: number) => void;
    readonly transport_write: (a: number, b: number, c: number, d: number) => void;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_export2: () => number;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export3: (a: number) => void;
    readonly __wbindgen_export4: (a: number, b: number) => number;
    readonly __wbindgen_export5: (a: number, b: number, c: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
