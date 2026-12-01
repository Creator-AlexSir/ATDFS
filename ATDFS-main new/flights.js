// Справочник рейсов: просмотр, добавление, редактирование, удаление
import {
  getFlights,
  createFlight,
  updateFlight,
  deleteFlight,
} from "./api.js";
import { can } from "./auth.js";

let editingCode = null;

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

export function renderFlights() {
  const tbody = document.getElementById("flights-body");
  if (!tbody) return;

  const flights = getFlights();
  const admin = can("manageFlights");

  if (flights.length === 0) {
    tbody.innerHTML =
      `<tr><td colspan="${admin ? 5 : 4}" class="hint">Рейсы не загружены — проверьте соединение с сервером.</td></tr>`;
    return;
  }

  tbody.innerHTML = flights
    .map((flight) => {
      const actions = admin
        ? `<td><button type="button" class="just-button" data-edit="${flight.code}">Изменить</button> ` +
          `<button type="button" class="just-button" data-delete="${flight.code}">Удалить</button></td>`
        : "";
      return (
        `<tr><td>${flight.code}</td><td>${flight.route}</td>` +
        `<td>${flight.departure}</td><td>${flight.capacity}</td>${actions}</tr>`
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
    renderFlights();
    document.dispatchEvent(new CustomEvent("flights:changed"));
  } catch (error) {
    alert(error.message);
  }
}

export function initFlights() {
  renderFlights();

  const el = elements();
  el.save?.addEventListener("click", saveFlight);
  el.cancel?.addEventListener("click", resetForm);

  el.tbody?.addEventListener("click", (event) => {
    const editButton = event.target.closest("[data-edit]");
    const deleteButton = event.target.closest("[data-delete]");

    if (editButton) {
      const flight = getFlights().find((item) => item.code === editButton.dataset.edit);
      if (flight) fillForm(flight);
    }
    if (deleteButton) removeFlight(deleteButton.dataset.delete);
  });

  document.addEventListener("role:changed", () => {
    if (!can("manageFlights")) resetForm();
    renderFlights();
  });
  document.addEventListener("flights:changed", () => renderFlights());
}
