// Viandas Tottis rules shared by the page and the API (api/_lib/viandas.js).

export const ADDRESSES = { casa: "Casa", oficina: "Oficina" }; // the real addresses live in the Tottis account
export const DEFAULT_ADDRESS = "casa";

// Cupos: use what's there first, then the smallest cuponera that covers the rest.
export function plan(menu, count) {
  const have = menu.cupos?.available ?? 0;
  const used = Math.min(have, count);
  const rest = count - used;
  const sorted = [...(menu.cuponeras || [])].sort((a, b) => a.size - b.size);
  const buy = rest > 0 ? (sorted.find((c) => c.size >= rest) || null) : null;
  const pay = buy ? buy.price : rest * (menu.pricePerVianda || 0); // no cuponera big enough: pay per vianda
  return { count, have, used, rest, buy, pay, left: have - used + (buy ? buy.size - rest : 0) };
}

// How many times each dish name was picked across past weeks ({ days: { date: { dish } | null } }).
export function counts(history) {
  const c = {};
  for (const week of history) for (const pick of Object.values(week.days || {})) if (pick) c[pick.dish] = (c[pick.dish] || 0) + 1;
  return c;
}

// Preselection: the most-picked dish of the day, otherwise Sexto's suggestion.
export function preselect(day, c) {
  let best = null;
  for (const d of day.dishes) if ((c[d.name] || 0) > (best ? c[best.name] : 0)) best = d;
  const id = (best || day.dishes.find((d) => d.id === day.suggested) || day.dishes[0]).id;
  return { id, why: best ? "fav" : "sexto" };
}

export const isClosed = (day, now) => now >= new Date(day.cutoff).getTime();
