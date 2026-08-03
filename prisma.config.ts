import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Code generation and schema validation do not connect. Runtime and migration commands still
  // receive the deployment DATABASE_URL; this local fallback keeps deterministic builds hermetic.
  datasource: { url: process.env.DATABASE_URL ?? "postgresql://curve:curve@127.0.0.1:5432/curve" },
});
