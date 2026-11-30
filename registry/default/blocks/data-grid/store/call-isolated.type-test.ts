/** Compile-only check: `callIsolated` returns the callback's value, `undefined` for a throw, and a promise that never rejects. */
import { callIsolated } from "../data-grid-sdk";

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertEqual = <A, B>(_ok: Equal<A, B>) => {};

declare const sync: () => number;
declare const async: () => Promise<string>;
declare const either: () => boolean | Promise<boolean>;
declare const nothing: () => void;
declare const throws: () => never;
declare const nested: () => PromiseLike<PromiseLike<number>>;

const syncResult = callIsolated("sync threw:", sync);
const asyncResult = callIsolated("async threw:", async);
const eitherResult = callIsolated("either threw:", either);
const nothingResult = callIsolated("nothing threw:", nothing);
const throwsResult = callIsolated("throws threw:", throws);
const nestedResult = callIsolated("nested threw:", nested);

assertEqual<typeof syncResult, number | undefined>(true);
assertEqual<typeof asyncResult, Promise<string | undefined>>(true);
assertEqual<typeof eitherResult, boolean | undefined | Promise<boolean | undefined>>(true);
assertEqual<typeof nothingResult, void | undefined>(true);
assertEqual<typeof throwsResult, undefined>(true);
assertEqual<typeof nestedResult, Promise<number | undefined>>(true);
