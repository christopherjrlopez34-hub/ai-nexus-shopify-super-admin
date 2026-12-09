import "dotenv/config";
import { app } from "./server.js";

const port = Number(process.env.PORT || 8787);
app.listen(port, () => console.log(`NEXUS Shopify operations app listening on http://localhost:${port}`));
