import { resolve } from "node:path";
import { config } from "dotenv";

// Integration tests use the dev Supabase project configured in .env.local.
config({ path: resolve(process.cwd(), ".env.local"), quiet: true });
