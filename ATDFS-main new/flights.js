// Справочник рейсов: просмотр, добавление, редактирование, удаление,
// а также просмотр и правка истории продаж выбранного рейса.
import {
  getFlights,
  getSalesSeries,
  saveSalesSeries,
  createFlight,
  updateFlight,
  deleteFlight,
} from "./api.js";
import { can } from "./auth.js";
import { createSeriesEditor } from "./series-editor.js";
import { importSeriesFromFile } from "./import-data.js";

let editingCode = null;
let seriesEditor = null;
let seriesCode = null;

function elements() {
  return {
    formTitle: document.getElementById("flight-form-title"),
    code: document.getElementById("flight-code"),
    route: document.getElementById("flight-route"),
    departure: document.getElementById("flight-departure"),
    capacity: document.getElementById("flight-capacity"),
    save: document.getElementById("flight-save"),
    cancel: document.getElementById("flight-cancel"),
    tbody: document.getElementById("flights-body"),
    seriesCard: document.getElementById("flight-series-card"),
    seriesTitle: document.getElementById("flight-series-title"),
    seriesClose: document.getElementById("flight-series-close"),
    seriesMount: document.getElementById("flight-series-editor"),
  };
}

function resetForm() {
  const el = elements();
  editingCode = null;
  if (el.formTitle) el.formTitle.textContent = "Добавить рейс";
  if (el.code) {
    el.code.value = "";
    el.code.disabled = false;
  }
  if (el.route) el.route.value = "";
  if (el.departure) el.departure.value = "";
  if (el.capacity) el.capacity.value = "";
}

function fillForm(flight) {
  const el = elements();
  editingCode = flight.code;
  if (el.formTitle) el.formTitle.textContent = `Редактирование рейса ${flight.code}`;
  if (el.code) {
    el.code.value = flight.code;
    el.code.disabled = true;
  }
  if (el.route) el.route.value = flight.route;
  if (el.departure) el.departure.value = flight.departureIso;
  if (el.capacity) el.capacity.value = flight.capacity;
}

function openSeries(code) {
  const el = elements();
  if (!seriesEditor || !el.seriesCard) return;

  seriesCode = code;
  if (el.seriesTitle) el.seriesTitle.textContent = `История продаж рейса ${code}`;
  seriesEditor.setReadOnly(!can("editSales"));
  seriesEditor.setSeries(getSalesSeries(code), { silent: true });
  el.seriesCard.classList.remove("hidden");
  el.seriesCard.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeSeries() {
  const el = elements();
  seriesCode = null;
  el.seriesCard?.classList.add("hidden");
}

async function saveSeries(values) {
  if (!seriesCode) return;

  if (!can("editSales")) {
    alert("У текущей роли нет прав на изменение истории продаж.");
    return;
  }

  const series = Array.isArray(values) ? values : seriesEditor.getSeries();
  if (series.length < 3) {
    alert("Нужно минимум 3 периода истории продаж.");
    return;
  }

  try {
    await saveSalesSeries(seriesCode, series);
    seriesEditor.setSeries(series, { silent: true });
    alert(`История продаж рейса ${seriesCode} сохранена в БД.`);
    document.dispatchEvent(new CustomEvent("sales:changed"));
  } catch (error) {
    alert(`Не удалось сохранить ряд: ${error.message}`);
  }
}

async function importSeries(file) {
  if (!can("editSales")) {
    alert("У текущей роли нет прав на изменение истории продаж.");
    return;
  }

  try {
    const values = await importSeriesFromFile(file);
    seriesEditor.setSeries(values);
    alert(
      `Загружено значений: ${values.length}.\n` +
        "Проверьте ряд и нажмите «Сохранить ряд в БД».",
    );
  } catch (error) {
    alert(`Не удалось прочитать файл: ${error.message}`);
  }
}

export function renderFlights() {
  const tbody = document.getElementById("flights-body");
  if (!tbody) return;

  const flights = getFlights();
  const editAllowed = can("manageFlights");

  if (flights.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="hint">Рейсы не загружены — проверьте соединение с сервером.</td></tr>';
    return;
  }

  tbody.innerHTML = flights
    .map((flight) => {
      const buttons = [
        `<button type="button" class="just-button" data-series="${flight.code}">История</button>`,
      ];
      if (editAllowed) {
        buttons.push(
          `<button type="button" class="just-button" data-edit="${flight.code}">Изменить</button>`,
          `<button type="button" class="just-button" data-delete="${flight.code}">Удалить</button>`,
        );
      }
      return (
        `<tr><td>${flight.code}</td><td>${flight.route}</td>` +
        `<td>${flight.departure}</td><td>${flight.capacity}</td>` +
        `<td class="actions-cell">${buttons.join(" ")}</td></tr>`
      );
    })
    .join("");
}

async function saveFlight() {
  const el = elements();
  const payload = {
    code: el.code?.value.trim(),
    route: el.route?.value.trim(),
    departure: el.departure?.value,
    capacity: el.capacity?.value,
  };

  try {
    if (editingCode) {
      await updateFlight(editingCode, payload);
      alert(`Рейс ${editingCode} сохранён`);
    } else {
      const created = await createFlight(payload);
      alert(`Рейс ${created?.code || payload.code} добавлен`);
    }
    resetForm();
    renderFlights();
    document.dispatchEvent(new CustomEvent("flights:changed"));
  } catch (error) {
    alert(error.message);
  }
}

async function removeFlight(code) {
  if (!confirm(`Удалить рейс ${code}? Вместе с ним удалится история продаж.`)) return;
  try {
    await deleteFlight(code);
    if (seriesCode === code) closeSeries();
    renderFlights();
    document.dispatchEvent(new CustomEvent("flights:changed"));
  } catch (error) {
    alert(error.message);
  }
}

export function initFlights() {
  renderFlights();

  const el = elements();

  seriesEditor = createSeriesEditor({
    onSave: (values) => saveSeries(values),
    onImport: (file) => importSeries(file),
  });
  seriesEditor.mount(el.seriesMount);
  seriesEditor.setReadOnly(!can("editSales"));

  el.save?.addEventListener("click", saveFlight);
  el.cancel?.addEventListener("click", resetForm);
  el.seriesClose?.addEventListener("click", closeSeries);

  el.tbody?.addEventListener("click", (event) => {
    const seriesButton = event.target.closest("[data-series]");
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");

    if (seriesButton) openSeries(seriesButton.dataset.series);
    if (editButton) {
      const flight = getFlights().find((item) => item.code === editButton.dataset.edit);
      if (flight) fillForm(flight);
    }
    if (deleteButton) removeFlight(deleteButton.dataset.delete);
  });

  document.addEventListener("role:changed", () => {
    if (!can("manageFlights")) resetForm();
    seriesEditor?.setReadOnly(!can("editSales"));
    renderFlights();
  });
  document.addEventListener("flights:changed", () => renderFlights());
  document.addEventListener("sales:changed", () => {
    if (seriesCode) seriesEditor.setSeries(getSalesSeries(seriesCode), { silent: true });
  });
}
