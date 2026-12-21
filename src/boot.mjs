// npm start: locally this runs one night shift. On Render it serves the morning reports and stays up.
// Render sets RENDER=true. A web service that runs the shift would exit and the deploy would fail.
const serve = process.env.RENDER === "true" || process.env.NIGHTSHIFT_SERVE === "1";
await import(serve ? "./serve.mjs" : "./index.mjs");
