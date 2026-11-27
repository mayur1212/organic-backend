import serverless from "serverless-http";
import app from "../../src/app.js";

export const handler = serverless(app, { basePath: "/.netlify/functions/api" });
