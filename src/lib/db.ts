import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

declare global { var __curvePrisma: PrismaClient | undefined }

export function hasPostgresConfiguration() { return Boolean(process.env.DATABASE_URL); }

export function getPrisma() {
  if (globalThis.__curvePrisma) return globalThis.__curvePrisma;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for Postgres persistence.");
  const client = new PrismaClient({ adapter: new PrismaPg(connectionString), log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"] });
  if (process.env.NODE_ENV !== "production") globalThis.__curvePrisma = client;
  return client;
}
