import { getPriceHistory, PRICE_STATUS_LABELS } from "./pricing.js";

export function renderJournal() {
  const tbody = document.getElementById("journal-body");
  if (!tbody) return;

  const list = getPriceHistory();
  if (list.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="hint">Записей пока нет — постройте прогноз на вкладке «Аналитика».</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map((entry) => {
      const status = PRICE_STATUS_LABELS[entry.status] || "—";
      const price = Number(entry.price).toLocaleString("ru-RU");
      return (
        `<tr><td>${entry.date}</td><td>${entry.flight || "—"}</td>` +
        `<td>${price} ₽</td><td>${status}</td>` +
        `<td>${entry.comment || "—"}</td></tr>`
      );
    })
    .join("");
}

export function initJournal() {
  renderJournal();
  document.addEventListener("pricehistory:changed", renderJournal);
}
