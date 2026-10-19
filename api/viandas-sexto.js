// Sexto's side of Viandas Tottis: PUT the weekly menu or the order status, GET a week. Bearer VIANDAS_SEXTO_TOKEN.
import { createViandas } from "./_lib/viandas.js";

const viandas = createViandas();

export const GET = (request) => viandas.sextoGet(request);
export const PUT = (request) => viandas.sextoPut(request);
