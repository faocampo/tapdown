export interface DatabaseClientResource {
  $disconnect(): Promise<void>;
}

export interface DatabasePoolResource {
  readonly ended: boolean;
  end(): Promise<void>;
}

export interface DatabaseResources<
  Client extends DatabaseClientResource,
  Pool extends DatabasePoolResource,
> {
  client: Client;
  pool: Pool;
}

/**
 * Owns one database client/pool pair for a process and serializes shutdown.
 * Resource references remain available until both disconnect operations settle,
 * so concurrent callers cannot create a replacement pool during shutdown.
 */
export class DatabaseLifecycle<
  Client extends DatabaseClientResource,
  Pool extends DatabasePoolResource,
> {
  private resources?: DatabaseResources<Client, Pool>;
  private closing?: Promise<void>;

  getOrCreate(factory: () => DatabaseResources<Client, Pool>) {
    if (this.closing) throw new Error("Database resources are shutting down.");
    if (this.resources) return this.resources;
    this.resources = factory();
    return this.resources;
  }

  current() {
    return this.resources;
  }

  close() {
    if (this.closing) return this.closing;
    const resources = this.resources;
    if (!resources) return Promise.resolve();

    const closing = (async () => {
      const errors: unknown[] = [];
      try {
        await resources.client.$disconnect();
      } catch (error) {
        errors.push(error);
      }
      try {
        if (!resources.pool.ended) await resources.pool.end();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, "Database shutdown failed.");
    })();
    this.closing = closing;
    void closing.finally(() => {
      if (this.resources === resources) this.resources = undefined;
      if (this.closing === closing) this.closing = undefined;
    }).catch(() => undefined);
    return closing;
  }
}
