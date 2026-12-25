import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";

const base = { DATABASE_URL: "postgres://u:p@localhost:5432/db", SOURCE_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64") };

describe("loadConfig", () => {
  it("applies safe defaults", () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({
      PORT: 3000,
      MODEL: "claude-opus-5-5",
      ASK_RATE_LIMIT_PER_MINUTE: 30,
      TRUST_PROXY: false,
      SOURCE_HOSTS: [],
      MAX_ROWS: 500,
    });
    expect(c.ANTHROPIC_API_KEY).toBeUndefined();
    expect(c.SOURCE_ENCRYPTION_KEY.length).toBe(32);
  });
  it("treats empty strings as unset and reads the host list", () => {
    const c = loadConfig({ ...base, ANTHROPIC_API_KEY: "", SOURCE_HOSTS: " SIS-Replica.internal, 10.0.0.5 ," });
    expect(c.ANTHROPIC_API_KEY).toBeUndefined();
    expect(c.SOURCE_HOSTS).toEqual(["sis-replica.internal", "10.0.0.5"]);
  });
  it("fails fast on bad values", () => {
    expect(() => loadConfig({ ...base, TRUST_PROXY: "maybe" })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ SOURCE_ENCRYPTION_KEY: base.SOURCE_ENCRYPTION_KEY })).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, SOURCE_ENCRYPTION_KEY: "c2hvcnQ=" })).toThrow(/32 bytes/);
    expect(() => loadConfig({ DATABASE_URL: base.DATABASE_URL })).toThrow(/SOURCE_ENCRYPTION_KEY/);
  });
});
