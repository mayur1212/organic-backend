import { resolve } from "node:path";
import serverless from "serverless-http";
import app from "../../src/app.js";

const connectionString = process.env.DATABASE_URL;
if (connectionString && URL.canParse(connectionString)) {
  const databaseUrl = new URL(connectionString);
  if (databaseUrl.hostname === "freshbasket-takkemayur456-2cf2.d.aivencloud.com") {
    const certificatePath = resolve(
      process.env.LAMBDA_TASK_ROOT ?? process.cwd(),
      "netlify/certificates/aiven-ca.pem",
    );
    databaseUrl.searchParams.set("sslmode", "verify-full");
    databaseUrl.searchParams.set("sslrootcert", certificatePath);
    process.env.DATABASE_URL = databaseUrl.toString();
  }
}

export const handler = serverless(app, { basePath: "/.netlify/functions/api" });
