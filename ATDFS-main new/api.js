// Клиент REST API: данные берутся из PostgreSQL через сервер (server/server.js)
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

export async function addPrice(entry) {
  const saved = await request("/api/prices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(entry),
  });
  state.prices = [saved, ...state.prices].slice(0, 100);
  return saved;
}

export async function saveSalesSeries(flight, values) {
  const result = await request(`/api/sales/${encodeURIComponent(flight)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ values }),
  });
  state.sales[flight] = [...values];
  return result;
}
