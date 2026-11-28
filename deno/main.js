// Stesso proxy di worker/worker.js, per Deno Deploy (accesso con GitHub, nessuna email da confermare).
// Entrypoint da indicare su Deno Deploy: deno/main.js
import worker from "../worker/worker.js";

const env = {
  ALLOWED_ORIGINS: Deno.env.get("ALLOWED_ORIGINS") || "https://lamiatv.github.io,https://uptekspa.github.io",
  ALLOWED_HOSTS: Deno.env.get("ALLOWED_HOSTS") || "",
  ALLOW_M3U: Deno.env.get("ALLOW_M3U") || "1",
  USER_AGENT: Deno.env.get("USER_AGENT") || "",
};

Deno.serve((request) => worker.fetch(request, env));
