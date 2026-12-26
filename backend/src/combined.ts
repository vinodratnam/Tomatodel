/**
 * Combined single-process entrypoint (`npm run start:combined`).
 * Runs both the Express API and the BullMQ background worker runtime inside
 * one Node.js process for free-tier deployments (e.g. Render Free Web Service).
 *
 * Works identically on Linux and Windows without shell-specific env syntax.
 */
process.env.RUN_WORKER_IN_API = 'true';
require('./server');
