import { getPrices, addPrice } from "./api.js";

// Базовая логика цены: спрос выше 80% вместимости — +10%,
// ниже 50% — −10%, иначе базовая цена. Результат зажат в границы.
export function calculateRecommendedPrice(
  forecastDemand,
  capacity,
  basePrice,
  minPrice = 0,
  maxPrice = Infinity,
) {
  let price = basePrice;

  if (capacity > 0) {
    if (forecastDemand > capacity * 0.8) {
      price = basePrice * 1.1;
    } else if (forecastDemand < capacity * 0.5) {
      price = basePrice * 0.9;
    }
  }

  return Math.min(Math.max(price, minPrice), maxPrice);
}

// ==================== ИСТОРИЯ ЦЕН (PostgreSQL) ================
export const PRICE_STATUS_LABELS = {
  recommended: "Рекомендована",
  corrected: "Скорректирована вручную",
  approved: "Утверждена",
};

export function getPriceHistory() {
  return getPrices();
}

export function getLastPrice() {
  const list = getPrices();
  return list.length ? list[0].price : null;
}

// Запись: { price, date, flight, comment, status }
export async function savePriceEntry(price, options = {}) {
  const entry = {
    price: Number(price),
    flight: options.flight || "",
    comment: options.comment || "ручная корректировка",
    status: options.status || "corrected",
  };

  const saved = await addPrice(entry);
  document.dispatchEvent(new CustomEvent("pricehistory:changed"));
  return saved;
}
