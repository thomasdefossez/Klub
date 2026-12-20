export function periodBounds() {
  const now = new Date();
  return {
    monthStart: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(),
    d30: new Date(now.getTime() - 30 * 864e5).toISOString(),
  };
}
