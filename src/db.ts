import "dotenv/config";
import { Pool } from "pg";

let pool: Pool | undefined;

export function database() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to access the catalog");
  }

  if (!pool) {
    pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
    pool.on("error", (error) => console.error("Idle PostgreSQL connection error", error));
  }

  return pool;
}
