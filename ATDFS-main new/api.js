// Клиент REST API: данные берутся из PostgreSQL через сервер (server/server.js)
import { getCurrentRole } from "./auth.js";

const state = {
  flights: [],
  prices: [],
  sales: {},
};

async function request(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    let message = `Ошибка запроса: ${response.status}`;
    try {
      const body = await response.json();
      if (body && body.error) message = body.error;
    } catch (e) {
      /* тело не JSON — оставляем стандартное сообщение */
    }
    throw new Error(message);
  }
  return response.json();
}

function jsonBody(payload, method = "POST") {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, role: getCurrentRole() }),
  };
}

export async function initBackend() {
  const data = await request("/api/state");
  state.flights = Array.isArray(data.flights) ? data.flights : [];
  state.prices = Array.isArray(data.prices) ? data.prices : [];
  state.sales = data.sales && typeof data.sales === "object" ? data.sales : {};
}

export function getFlights() {
  return state.flights;
}

export function getSalesSeries(flight) {
  return state.sales[flight] || [];
}

export function getPrices() {
  return state.prices;
}

async function refreshFlights() {
  state.flights = await request("/api/flights");
  return state.flights;
}

async function refreshPrices() {
  state.prices = await request("/api/prices");
  return state.prices;
}

export async function addPrice(entry) {
  const saved = await request("/api/prices", jsonBody(entry));
  state.prices = [saved, ...state.prices].slice(0, 100);
  return saved;
}

export async function approvePrice(id, comment) {
  const saved = await request(`/api/prices/${id}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role: getCurrentRole(), comment }),
  });
  await refreshPrices();
  return saved;
}

export async function deletePrice(id) {
  await request(`/api/prices/${id}?role=${encodeURIComponent(getCurrentRole())}`, {
    method: "DELETE",
  });
  await refreshPrices();
}

export async function saveSalesSeries(flight, values) {
  const result = await request(
    `/api/sales/${encodeURIComponent(flight)}`,
    jsonBody({ values }, "PUT"),
  );
  state.sales[flight] = [...values];
  return result;
}

export async function createFlight(flight) {
  const created = await request("/api/flights", jsonBody(flight));
  await refreshFlights();
  return created;
}

export async function updateFlight(code, flight) {
  const updated = await request(`/api/flights/${encodeURIComponent(code)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...flight, role: getCurrentRole() }),
  });
  await refreshFlights();
  return updated;
}

export async function deleteFlight(code) {
  await request(`/api/flights/${encodeURIComponent(code)}?role=${encodeURIComponent(getCurrentRole())}`, {
    method: "DELETE",
  });
  await refreshFlights();
}
