/**
 * Vendored from `@standard-schema/spec` v1 (https://github.com/standard-schema/standard-schema) so
 * shipped registry code has zero runtime/type dependency on the package — the spec is
 * frozen at version 1, so drift risk is ~nil; a type-level conformance test (data-grid.type-test.ts)
 * asserts this vendored copy stays assignable to/from the real package's type in both directions,
 * so any future drift fails `tsc` instead of silently diverging. `@standard-schema/spec` is still a
 * repo devDependency (types-only, for that conformance test) — never imported by shipped code.
 */
export type StandardSchemaV1<Input = unknown, Output = Input> = {
  /** The Standard Schema properties. */
  readonly "~standard": StandardSchemaV1Props<Input, Output>;
};

/** The `~standard` member of a Standard Schema v1 validator. */
export interface StandardSchemaV1Props<Input = unknown, Output = Input> {
  /** The version number of the standard. */
  readonly version: 1;
  /** The vendor name of the schema library. */
  readonly vendor: string;
  /** Validates unknown input values. */
  readonly validate: (value: unknown) => StandardSchemaV1Result<Output> | Promise<StandardSchemaV1Result<Output>>;
  /** Inferred types associated with the schema. */
  readonly types?: StandardSchemaV1Types<Input, Output> | undefined;
}

/** Result of one `"~standard".validate()` call: `issues` set means failure, never thrown. */
export type StandardSchemaV1Result<Output> = StandardSchemaV1SuccessResult<Output> | StandardSchemaV1FailureResult;

/** The result of a Standard Schema v1 validation that passed. */
export interface StandardSchemaV1SuccessResult<Output> {
  /** The typed output value. */
  readonly value: Output;
  /** A falsy value for `issues` indicates success. */
  readonly issues?: undefined;
}

/** The result of a Standard Schema v1 validation that failed, with its issues. */
export interface StandardSchemaV1FailureResult {
  /** The issues of failed validation. */
  readonly issues: ReadonlyArray<StandardSchemaV1Issue>;
}

/** One validation failure; cell values are scalars so `path` (when present) is a flat dot-joined prefix. */
export interface StandardSchemaV1Issue {
  /** The error message of the issue. */
  readonly message: string;
  /** The path of the issue, if any. */
  readonly path?: ReadonlyArray<PropertyKey | StandardSchemaV1PathSegment> | undefined;
}

/** One key in the path of a Standard Schema v1 issue. */
export interface StandardSchemaV1PathSegment {
  /** The key representing a path segment. */
  readonly key: PropertyKey;
}

/** The input and output types that a Standard Schema v1 validator carries. */
export interface StandardSchemaV1Types<Input = unknown, Output = Input> {
  /** The input type of the schema. */
  readonly input: Input;
  /** The output type of the schema. */
  readonly output: Output;
}

// Merged onto the type like the official package, so consumers write `StandardSchemaV1.InferInput<S>`.
// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace StandardSchemaV1 {
  /** Infers the input type of a Standard Schema. */
  export type InferInput<Schema extends StandardSchemaV1> = NonNullable<Schema["~standard"]["types"]>["input"];
  /** Infers the output type of a Standard Schema. */
  export type InferOutput<Schema extends StandardSchemaV1> = NonNullable<Schema["~standard"]["types"]>["output"];
}
