/* The Worker's front door. The app and its sync (worker.js) are untouched by Claude's
   connector: only the connector's own addresses go to claude.js, and without its storage
   (OAUTH_KV) the connector is simply off. */
import app from "./worker.js";
import { isClaudePath, claude } from "./claude.js";

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    return env.OAUTH_KV && isClaudePath(url.pathname) ? claude(request, env, ctx, url) : app.fetch(request, env, ctx);
  },
};
