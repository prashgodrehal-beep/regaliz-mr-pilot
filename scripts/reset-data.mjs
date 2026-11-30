// Deletes the local data file; the app re-seeds the 5 sample scenarios on next start.
import fs from "node:fs";
const f = process.env.VP_DATA_FILE || "./data/db.json";
fs.rmSync(f, { force: true });
console.log(`Removed ${f}. Restart the server to re-seed.`);
