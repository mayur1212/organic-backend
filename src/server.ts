import "dotenv/config";
import { app } from "./app.js";
import { database } from "./db.js";

const port = Number(process.env.PORT || 5000);
app.listen(port, async () => {
  console.log(`Server running on http://localhost:${port}`);

  try {
    const { rows } = await database().query<{ name: string }>(
      "SELECT current_database() AS name",
    );
    console.log(`PostgreSQL connected to ${rows[0]!.name}`);
  } catch {
    console.error("PostgreSQL connection failed. Check DATABASE_URL and whether PostgreSQL is running.");
  }
});
