// Таблица рейсов: данные читаются из БД через API
import { getFlights } from "./api.js";

export function renderFlights() {
  const tbody = document.getElementById("flights-body");
  if (!tbody) return;

  const flights = getFlights();
  if (flights.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="4" class="hint">Рейсы не загружены — проверьте соединение с сервером.</td></tr>';
    return;
  }

  tbody.innerHTML = flights
    .map(
      (flight) =>
        `<tr><td>${flight.code}</td><td>${flight.route}</td>` +
        `<td>${flight.departure}</td><td>${flight.capacity}</td></tr>`,
    )
    .join("");
}

export function initFlights() {
  renderFlights();
}
