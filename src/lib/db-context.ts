import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient } from "pg";

export type DatabaseRequestContext = {
  userId?: string;
  workspaceId?: string;
};

const contextStorage = new AsyncLocalStorage<DatabaseRequestContext>();
const wrappedClient = Symbol("curveRlsWrappedClient");
const transactionState = Symbol("curveRlsTransactionState");

type RlsClient = PoolClient & {
  [wrappedClient]?: boolean;
  [transactionState]?: boolean;
};

const transactionStart = /^begin(?:\s|$)/i;
const transactionEnd = /^(?:commit|rollback)(?:\s|$)/i;

function queryText(query: unknown) {
  if (typeof query === "string") return query.trim();
  if (query && typeof query === "object" && "text" in query && typeof query.text === "string") return query.text.trim();
  return "";
}

function claimsFor(context: DatabaseRequestContext) {
  return JSON.stringify({
    sub: context.userId,
    app_metadata: context.workspaceId ? { workspace_id: context.workspaceId } : {},
  });
}

type RawQuery = (...args: unknown[]) => unknown;

async function setClaims(query: RawQuery, context: DatabaseRequestContext, local = false) {
  await Promise.resolve(query({
    text: "select set_config('request.jwt.claims', $1, $4), set_config('request.jwt.claim.sub', $2, $4), set_config('request.workspace_id', $3, $4)",
    values: [claimsFor(context), context.userId ?? "", context.workspaceId ?? "", local],
  }));
}

async function clearClaims(query: RawQuery) {
  await Promise.resolve(query({
    text: "select set_config('request.jwt.claims', '', false), set_config('request.jwt.claim.sub', '', false), set_config('request.workspace_id', '', false)",
    values: [],
  }));
}

/**
 * Wrap a pg client so every query evaluates RLS with the current trusted
 * server context. The context is set and cleared on the same pooled client;
 * transaction queries retain it until COMMIT/ROLLBACK.
 */
export function wrapPoolClientForRls<T extends PoolClient>(client: T): T {
  const target = client as T & RlsClient;
  if (target[wrappedClient]) return client;
  target[wrappedClient] = true;
  const originalQuery = client.query.bind(client) as unknown as RawQuery;

  target.query = ((...args: unknown[]) => {
    const context = getDbRequestContext();
    if (!context || (!context.userId && !context.workspaceId)) return originalQuery(...args);

    const callback = typeof args.at(-1) === "function"
      ? args.at(-1) as (error: Error | null, result?: unknown) => void
      : undefined;
    const queryArgs = callback ? args.slice(0, -1) : args;
    const execute = async () => {
      const text = queryText(queryArgs[0]);
      const startsTransaction = transactionStart.test(text);
      const endsTransaction = transactionEnd.test(text);
      const inTransaction = Boolean(target[transactionState]);

      if (!inTransaction && !startsTransaction) {
        await setClaims(originalQuery, context);
        try {
          return await Promise.resolve(originalQuery(...queryArgs));
        } finally {
          await clearClaims(originalQuery);
        }
      }

      if (startsTransaction) {
        const result = await Promise.resolve(originalQuery(...queryArgs));
        target[transactionState] = true;
        try {
          await setClaims(originalQuery, context, true);
          return result;
        } catch (error) {
          target[transactionState] = false;
          await Promise.resolve(originalQuery("rollback")).catch(() => undefined);
          throw error;
        }
      }

      try {
        const result = await Promise.resolve(originalQuery(...queryArgs));
        if (endsTransaction) {
          target[transactionState] = false;
          await clearClaims(originalQuery);
        }
        return result;
      } catch (error) {
        if (endsTransaction) {
          target[transactionState] = false;
          await clearClaims(originalQuery);
        }
        throw error;
      }
    };

    if (callback) {
      void execute().then(
        (result) => callback(null, result),
        (error: unknown) => callback(error instanceof Error ? error : new Error("Database query failed.")),
      );
      return undefined;
    }
    return execute();
  }) as unknown as T["query"];
  return client;
}

export function getDbRequestContext() {
  return contextStorage.getStore();
}

export function setDbRequestContext(context: DatabaseRequestContext) {
  contextStorage.enterWith({ ...context });
}

export function runWithDbRequestContext<T>(context: DatabaseRequestContext, callback: () => T) {
  return contextStorage.run({ ...context }, callback);
}

export function resetDbRequestContextForTests() {
  contextStorage.disable();
}

export function rlsClaimsForTests(context: DatabaseRequestContext) {
  return claimsFor(context);
}
