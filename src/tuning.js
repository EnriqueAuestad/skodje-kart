// Leser alle styringstall fra content/tuning.json.
// Bruk:  T.fart.toppfart, T.sving.grep osv.  Panelet endrer disse direkte mens spillet går.

const STORE_KEY = 'skodjeKart.tuning';

export const T = {};          // gjeldende tall:  T[gruppe][navn] = tall
export let tuningFile = {};   // hele fila (med min/max/forklaring)
let fileValues = {};          // tallene slik de står i fila

export async function loadTuning() {
  tuningFile = await (await fetch('content/tuning.json')).json();
  for (const [group, items] of Object.entries(tuningFile)) {
    if (group.startsWith('_')) continue;
    T[group] = {}; fileValues[group] = {};
    for (const [key, def] of Object.entries(items)) {
      T[group][key] = def.verdi; fileValues[group][key] = def.verdi;
    }
  }
  // Justeringer fra panelet huskes i nettleseren, men bare så lenge fila ikke er endret siden.
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved && saved.base === JSON.stringify(fileValues)) {
      for (const g in saved.values) for (const k in saved.values[g])
        if (T[g] && k in T[g]) T[g][k] = saved.values[g][k];
    }
  } catch { /* ignorer */ }
  return T;
}

export function saveTuning() {
  localStorage.setItem(STORE_KEY, JSON.stringify({ base: JSON.stringify(fileValues), values: T }));
}

export function resetTuning() {
  localStorage.removeItem(STORE_KEY);
  for (const g in fileValues) for (const k in fileValues[g]) T[g][k] = fileValues[g][k];
}

export function isChanged(g, k) { return T[g][k] !== fileValues[g][k]; }

/** Lager ny tekst for content/tuning.json med dagens tall. */
export function exportTuningJson() {
  const out = structuredClone(tuningFile);
  for (const g in T) for (const k in T[g]) out[g][k].verdi = T[g][k];
  return JSON.stringify(out, null, 2);
}
