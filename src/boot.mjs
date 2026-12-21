// npm start: locally this keeps one night shift alive until it finishes. On Render it serves the morning reports.
// Render sets RENDER=true. A web service that runs the shift would exit and the deploy would fail.
const serve = process.env.RENDER === "true" || process.env.NIGHTSHIFT_SERVE === "1";
await import(serve ? "./serve.mjs" : "./watch.mjs");
