/**
 * Sanity check that the lockdown tests are meaningful: the same tables ARE
 * reachable with the secret key (server-side access path).
 */
import { describe, expect, it } from "vitest";
import { secretClient } from "../helpers/supabase";

describe("secret key", () => {
  it("can select from restaurants", async () => {
    const { data, error } = await secretClient().from("restaurants").select("id").limit(1);
    expect(error).toBeNull();
    expect(Array.isArray(data)).toBe(true);
  });
});
