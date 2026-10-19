// GET -> this week's menu, saved choices, order status and history. POST -> save choices ("Listo") and ping Sexto.
// Logged-in only: without a session it answers 404, like the private pages.
import { createViandas } from "./_lib/viandas.js";

const viandas = createViandas();

export const GET = (request) => viandas.appGet(request);
export const POST = (request) => viandas.appPost(request);
