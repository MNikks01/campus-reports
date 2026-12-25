import { z } from "zod";
import { line } from "../../lib/params.js";

const Ident = z
  .string()
  .trim()
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,62}$/, "must be a plain identifier");
const Hidden = z
  .array(
    z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z_][a-z0-9_]{0,62}\.[a-z_][a-z0-9_]{0,62}$/, "must be table.column"),
  )
  .max(500);

/** A Postgres URL to one of SOURCE_HOSTS. Only sslmode may be set: other options could undo the read-only settings. */
export const sourceUrl = (hosts: string[]) =>
  z
    .string()
    .max(2_000)
    .refine((s) => {
      try {
        const u = new URL(s);
        return (u.protocol === "postgres:" || u.protocol === "postgresql:") && u.hostname !== "";
      } catch {
        return false;
      }
    }, "must be a postgres:// URL")
    .refine((s) => [...new URL(s).searchParams.keys()].every((k) => k === "sslmode"), "only sslmode may be set in the URL")
    .refine((s) => hosts.includes(new URL(s).hostname.toLowerCase()), "that host is not in SOURCE_HOSTS");

export const SourceBody = (hosts: string[]) =>
  z.object({
    name: line(80),
    url: sourceUrl(hosts),
    schema: Ident.default("public"),
    hiddenColumns: Hidden.default([]),
    minCellSize: z.number().int().min(0).max(100).default(5),
  });

export const SourceUpdate = z.object({ hiddenColumns: Hidden.optional(), minCellSize: z.number().int().min(0).max(100).optional() });
