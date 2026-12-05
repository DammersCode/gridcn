/** Compile-time-only check: a generated delegate assigns to the `model` option; its typed arguments are why the adapter downcasts once. */
import type { PrismaModelCalls, PrismaModelDelegate } from "./create-prisma-grid-query";

// The shape of a generated `prisma.user` delegate: each call checks its argument against the model's own argument type.
type SelectSubset<T, U> = { [K in keyof T]: K extends keyof U ? T[K] : never };
type PrismaPromise<T> = Promise<T> & { [Symbol.toStringTag]: "PrismaPromise" };
type UserWhere = { id?: number | undefined; name?: string | null | undefined };
type UserFindManyArgs = { where?: UserWhere; select?: { id?: boolean; name?: boolean }; skip?: number; take?: number };
type UserGroupByArgs = { by: ("id" | "name")[]; where?: UserWhere; _count?: { _all?: boolean } };
type UserDelegate = {
  findMany<T extends UserFindManyArgs>(args?: SelectSubset<T, UserFindManyArgs>): PrismaPromise<{ id: number; name: string | null }[]>;
  count<T extends { where?: UserWhere }>(args?: SelectSubset<T, { where?: UserWhere }>): PrismaPromise<number>;
  groupBy<T extends UserGroupByArgs>(args: SelectSubset<T, UserGroupByArgs>): PrismaPromise<{ id: number; name: string | null }[]>;
  aggregate<T extends { where?: UserWhere }>(args: SelectSubset<T, { where?: UserWhere }>): PrismaPromise<{ _count: number }>;
};

declare const user: UserDelegate;
export const option: PrismaModelDelegate = user;
// @ts-expect-error a model's own argument types take no shared row, so the adapter downcasts the option once
export const calls: PrismaModelCalls = user;
