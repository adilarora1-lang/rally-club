import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import worker from "../dist/server/index.js";

export function workerFixture(t, resource = "games", env = {}) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const dir = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  const DB = {
    prepare(sql) {
      const s = sqlite.prepare(sql);
      return {
        bind: (...v) => ({
          first: () => s.get(...v),
          all: () => ({ results: s.all(...v) }),
          run: () => ({ meta: s.run(...v) }),
        }),
      };
    },
    batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results = statements.map((s) => s.run());
        sqlite.exec("COMMIT");
        return results;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  };
  const device =
    (account, cookie = crypto.randomUUID()) =>
    async (path, body, endpoint = resource) => {
      const origin = "https://club.test";
      return worker.fetch(
        new Request(origin + "/api/" + endpoint + path, {
          method: body ? "POST" : "GET",
          headers: {
            origin,
            cookie: "rally_guest=" + cookie,
            "content-type": "application/json",
            ...(account ? { "oai-authenticated-user-id": account } : {}),
          },
          body: body && JSON.stringify(body),
        }),
        { ...env, DB },
      );
    };
  return { device, DB };
}
