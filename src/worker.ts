import { httpServerHandler } from "cloudflare:node";
import { app } from "./server.js";

// Cloudflare's Node HTTP adapter hosts the existing Express API.
// Static files are served by the Workers assets binding before this handler
// for all paths except /api/* (configured in wrangler.jsonc).
app.listen(8787);

export default httpServerHandler({ port: 8787 });
