// Stesso proxy di worker/worker.js, per Vercel (accesso con GitHub).
// Indirizzo da usare nell'app: https://<progetto>.vercel.app/api/proxy
import worker from "../worker/worker.js";

const env = {
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || "https://lamiatv.github.io,https://uptekspa.github.io",
  ALLOWED_HOSTS: process.env.ALLOWED_HOSTS || "",
  ALLOW_M3U: process.env.ALLOW_M3U || "1",
  USER_AGENT: process.env.USER_AGENT || "",
};

export function GET(request) { return worker.fetch(request, env); }
export function OPTIONS(request) { return worker.fetch(request, env); }
