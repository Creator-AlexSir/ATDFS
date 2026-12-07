import { getPriceHistory, PRICE_STATUS_LABELS } from "./pricing.js";
import { can } from "./auth.js";
import { deletePrice } from "./api.js";

export function renderJournal() {
  const tbody = document.getElementById("journal-body");
  if (!tbody) return;

  const editable = can("editSales");
  const list = getPriceHistory();

  if (list.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="6" class="hint">Записей пока нет — постройте прогноз на вкладке «Аналитика».</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map((entry) => {
      const status = PRICE_STATUS_LABELS[entry.status] || "—";
      const price = Number(entry.price).toLocaleString("ru-RU");
      const actions = editable
        ? `<td><button type="button" class="just-button" data-remove="${entry.id}">Удалить</button></td>`
        : `<td class="hint">—</td>`;
      return (
        `<tr><td>${entry.date}</td><td>${entry.flight || "—"}</td>` +
        `<td>${price} ₽</td><td>${status}</td>` +
        `<td>${entry.comment || "—"}</td>${actions}</tr>`
      );
    })
    .join("");
}

async function removeEntry(id) {
  if (!confirm("Удалить запись из истории цен?")) return;
  try {
    await deletePrice(id);
    document.dispatchEvent(new CustomEvent("pricehistory:changed"));
    renderJournal();
  } catch (error) {
    alert(error.message);
  }
}

export function initJournal() {
  renderJournal();
  document.addEventListener("pricehistory:changed", renderJournal);
  document.addEventListener("role:changed", renderJournal);

  document.getElementById("journal-body")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove]");
    if (button) removeEntry(button.dataset.remove);
  });
}
