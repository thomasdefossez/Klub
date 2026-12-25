// Calcul d'une tournée, sans base ni réseau (testé dans tests/tour.test.mjs). Une place = [longitude, latitude].
export type Place = [number, number];

/** Mètres à vol d'oiseau : assez juste à l'échelle d'une ville. */
export function metres(a: Place, b: Place): number {
  const rad = Math.PI / 180;
  const x = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  return Math.hypot(x, (b[1] - a[1]) * rad) * 6371008;
}
export const lengthOf = (path: Place[]) => path.slice(1).reduce((sum, p, i) => sum + metres(path[i], p), 0);

/** Distances entre toutes les places, à vol d'oiseau. Avec un dépôt, il a le dernier rang. */
export function crow(places: Place[], depot: Place | null = null): Float64Array[] {
  const all = depot ? [...places, depot] : places;
  return all.map((a) => Float64Array.from(all, (b) => metres(a, b)));
}

/**
 * Un ordre de passage court, du dépôt (s'il y en a un, au dernier rang de « between ») au dernier abonné, sans retour. Rend les rangs.
 * Plusieurs départs (toujours le plus proche, et l'ordre actuel), chacun amélioré tant qu'un morceau retourné ou déplacé raccourcit la tournée,
 * puis des essais au hasard, toujours les mêmes. Jamais plus long que l'ordre actuel ; le plus court possible sur les petites tournées, très proche sur les grandes.
 */
export function shortTour(between: Float64Array[], hasDepot: boolean): number[] {
  const n = between.length - (hasDepot ? 1 : 0);
  const current = Array.from({ length: n }, (_, i) => i);
  if (n < 2) return current;
  // Sans dépôt, commencer où l'on veut ne coûte rien
  const d = hasDepot ? between : [...between.map((row) => Float64Array.from([...row, 0])), new Float64Array(n + 1)];
  const total = (t: number[]) => t.reduce((sum, p, i) => sum + d[i ? t[i - 1] : n][p], 0);

  const nearest = (first: number | null) => {
    const left = new Set(current);
    const t: number[] = [];
    let at = n;
    while (left.size) {
      let next = -1;
      if (!t.length && first !== null) next = first;
      else for (const p of left) if (next < 0 || d[at][p] < d[at][next]) next = p;
      t.push(next);
      left.delete(next);
      at = next;
    }
    return t;
  };

  const improve = (start: number[]) => {
    let t = start;
    const at = (i: number) => (i < 0 ? n : t[i]);
    const link = (a: number, i: number) => (i < n ? d[a][t[i]] : 0); // après le dernier : rien
    for (let pass = 0, better = true; better && pass < 60; pass++) {
      better = false;
      // Retourner le morceau i..j : défait les croisements
      for (let i = 0; i < n - 1; i++) {
        for (let j = i + 1; j < n; j++) {
          if (d[at(i - 1)][t[j]] + link(t[i], j + 1) - d[at(i - 1)][t[i]] - link(t[j], j + 1) < -0.01) {
            for (let a = i, b = j; a < b; a++, b--) [t[a], t[b]] = [t[b], t[a]];
            better = true;
          }
        }
      }
      // Déplacer un à trois abonnés de suite ailleurs, à l'endroit ou à l'envers
      for (let size = 1; size <= Math.min(3, n - 1); size++) {
        for (let i = 0; i + size <= n; i++) {
          const [a, b] = [t[i], t[i + size - 1]];
          const gain = d[at(i - 1)][a] + link(b, i + size) - (i + size < n ? d[at(i - 1)][t[i + size]] : 0);
          let best = -0.01, where = -2, turned = false;
          for (let k = -1; k < n; k++) { // entre k et k + 1
            if (k >= i - 1 && k < i + size) continue;
            const old = k + 1 < n ? d[at(k)][t[k + 1]] : 0;
            for (const flip of [false, true]) {
              const [head, tail] = flip ? [b, a] : [a, b];
              const cost = d[at(k)][head] + link(tail, k + 1) - old - gain;
              if (cost < best) { best = cost; where = k; turned = flip; }
            }
          }
          if (where === -2) continue;
          const piece = t.slice(i, i + size);
          if (turned) piece.reverse();
          const after = where < 0 ? null : t[where];
          t = [...t.slice(0, i), ...t.slice(i + size)];
          t.splice(after === null ? 0 : t.indexOf(after) + 1, 0, ...piece);
          better = true;
        }
      }
    }
    return t;
  };

  // Sans dépôt, on essaie plusieurs premiers abonnés ; peu au-delà de 60, où chaque essai devient long
  const firsts = hasDepot ? [null] : n <= 60 ? current : [0, 1, 2, 3].map((k) => Math.floor((k * n) / 4));
  let [win, short] = [current, total(current)];
  for (const start of [[...current], ...firsts.map(nearest)]) {
    const t = improve(start);
    const m = total(t);
    if (m < short - 0.01) [win, short] = [t, m];
  }
  // Quatre morceaux remis dans un autre ordre, puis améliorés : sort des impasses que les petits changements ne voient pas
  if (n > 4) {
    let seed = 20261225;
    const pick = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max; };
    for (let left = Math.min(1000, Math.floor(400_000 / (n * n))); left > 0; left--) {
      const [a, b, c] = [1 + pick(n - 1), 1 + pick(n - 1), 1 + pick(n - 1)].sort((x, y) => x - y);
      const t = improve([...win.slice(0, a), ...win.slice(b, c), ...win.slice(a, b), ...win.slice(c)]);
      const m = total(t);
      if (m < short - 0.01) [win, short] = [t, m];
    }
  }
  return win;
}

/** Contour d'un secteur : l'enveloppe de ses points. */
export function outline(places: Place[]): Place[] {
  const p = [...places].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Place[]) => {
    const h: Place[] = [];
    for (const c of list) {
      while (h.length > 1) {
        const [o, a] = [h[h.length - 2], h[h.length - 1]];
        if ((a[0] - o[0]) * (c[1] - o[1]) - (a[1] - o[1]) * (c[0] - o[0]) > 0) break;
        h.pop();
      }
      h.push(c);
    }
    return h.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}
