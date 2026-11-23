import {
  convertToRawFormula,
  extractIndicesFromRaw,
  estimateCoefficientsFromData,
  calculateModel,
  calculateMape,
} from "./math.js";
import { plotGraph, plotGraphEmpty } from "./chart.js";
import { calculateRecommendedPrice, savePriceEntry } from "./pricing.js";
import { parseSeries, isValidSeries, isValidCapacity } from "./validation.js";
import { getCurrentRole } from "./auth.js";
import { getFlights, getSalesSeries, saveSalesSeries } from "./api.js";

// Демо-параметры цены (базовая цена билета и допустимый коридор)
const BASE_PRICE = 10000;
const MIN_PRICE = 9000;
const MAX_PRICE = 11000;

// Демонстрационный ряд, если в БД по рейсу ещё нет истории продаж
const TEST_SERIES = [10, 15, 20, 25, 30, 35, 40];

let lastForecast = null;

export function getLastForecast() {
  return lastForecast;
}

const SUBSCRIPT = { 0: "₀", 1: "₁", 2: "₂", 3: "₃", 4: "₄", 5: "₅", 6: "₆", 7: "₇", 8: "₈", 9: "₉" };

function subscript(index) {
  return String(index)
    .split("")
    .map((d) => SUBSCRIPT[d] || d)
    .join("");
}

function formatMoney(value) {
  return `${Math.round(value).toLocaleString("ru-RU")} ₽`;
}

// "x[t] = a0 + a1*t (Линейный тренд)" -> "a0 + a1*t"
function formulaExpression(select) {
  if (!select || !select.value) return "";
  const parts = select.value.split("=");
  if (parts.length < 2) return select.value.trim();
  return parts
    .slice(1)
    .join("=")
    .replace(/\s*\([^)]*\)\s*$/, "")
    .trim();
}

function getElements(root) {
  const selects = [...root.querySelectorAll("select")];
  return {
    textarea: root.querySelector("textarea"),
    formulaSelect: selects.find((s) =>
      [...s.options].some((o) => o.text.includes("x[t]")),
    ),
    flightSelect: selects.find(
      (s) => ![...s.options].some((o) => o.text.includes("x[t]")),
    ),
    horizonInput: root.querySelector('input[value="10"]'),
    capacityInput: root.querySelector('input[value="150"]'),
    resultsBody: root.querySelector("#results-body"),
    priceValue: root.querySelector("#price-value"),
    priceStatus: root.querySelector("#price-status"),
    manualPrice: root.querySelector("#manual-price"),
    saveButton: root.querySelector("#save-price"),
  };
}

function flightCode(els) {
  return els.flightSelect ? els.flightSelect.value.split(" ")[0] : "";
}

function renderResults(els, coeffs, indices, mape) {
  if (!els.resultsBody) return;

  const rows = indices.map((idx) => {
    const value = Number(coeffs[`a${idx}`]) || 0;
    return (
      `<tr><td>Коэффициент α${subscript(idx)}</td>` +
      `<td class="num">${value.toFixed(4)}</td></tr>`
    );
  });

  if (mape !== null) {
    const ok = mape <= 10;
    rows.push(
      `<tr><td>MAPE (точность)</td>` +
        `<td class="num${ok ? " text-success" : ""}">${mape.toFixed(1)}% (норма ≤ 10%)</td></tr>`,
    );
  } else {
    rows.push(
      '<tr><td>MAPE (точность)</td><td class="num">—</td></tr>',
    );
  }

  els.resultsBody.innerHTML = rows.join("");
}

function renderPrice(els, price, statusText) {
  if (els.priceValue) els.priceValue.textContent = formatMoney(price);
  if (els.priceStatus) els.priceStatus.textContent = statusText;
  if (els.manualPrice) els.manualPrice.value = String(Math.round(price));
}

function demandStatusText(demand, capacity) {
  const share = capacity > 0 ? Math.round((demand / capacity) * 100) : 0;
  if (share > 80) return `Спрос высокий (${share}%) — повышение`;
  if (share < 50) return `Спрос низкий (${share}%) — снижение`;
  return `Спрос в норме (${share}%)`;
}

async function buildForecast(root) {
  const els = getElements(root);
  if (!els.textarea || !els.formulaSelect) return;

  if (!isValidSeries(els.textarea.value)) {
    plotGraphEmpty();
    alert("Введите не менее 3 числовых значений истории продаж.");
    return null;
  }

  if (!isValidCapacity(els.capacityInput?.value)) {
    plotGraphEmpty();
    alert("Вместимость должна быть числом больше нуля.");
    return null;
  }

  const history = parseSeries(els.textarea.value);
  const rawFormula = convertToRawFormula(formulaExpression(els.formulaSelect));
  if (!rawFormula) {
    plotGraphEmpty();
    alert("Выберите формулу модели.");
    return null;
  }

  const indices = extractIndicesFromRaw(rawFormula);
  if (indices.length === 0) {
    plotGraphEmpty();
    alert("В формуле нет коэффициентов a0, a1...");
    return null;
  }

  const coeffs = estimateCoefficientsFromData(rawFormula, indices, history);
  if (!coeffs) {
    plotGraphEmpty();
    alert("Не удалось рассчитать коэффициенты (матрица вырождена).");
    return null;
  }

  const horizon = Math.max(1, parseInt(els.horizonInput?.value, 10) || 10);
  const capacity = parseInt(els.capacityInput.value, 10);

  const fullSeries = calculateModel(
    rawFormula,
    indices,
    coeffs,
    history.length + horizon,
  );
  const forecast = fullSeries.slice(history.length);
  const fittedHistory = fullSeries.slice(0, history.length);
  const mape = calculateMape(history, fittedHistory);

  plotGraph(history, forecast, history.length);
  renderResults(els, coeffs, indices, mape);

  const demand = forecast.length ? Math.max(...forecast) : 0;
  const price = calculateRecommendedPrice(
    demand,
    capacity,
    BASE_PRICE,
    MIN_PRICE,
    MAX_PRICE,
  );

  renderPrice(els, price, demandStatusText(demand, capacity));

  const flight = flightCode(els);
  // Менеджер только просматривает — в базу ничего не пишем
  if (getCurrentRole() !== "manager") {
    try {
      await savePriceEntry(price, {
        status: "recommended",
        flight,
        comment: `Прогноз спроса ${Math.round((demand / capacity) * 100)}%, MAPE ${
          mape === null ? "—" : mape.toFixed(1) + "%"
        }`,
      });
      await saveSalesSeries(flight, history);
    } catch (error) {
      console.error(error);
      alert(`Не удалось сохранить данные в БД: ${error.message}`);
    }
  }

  lastForecast = {
    flight,
    values: forecast.map((value, i) => ({
      t: history.length + i,
      value,
    })),
  };

  document.dispatchEvent(new CustomEvent("forecast:updated"));

  return { coeffs, demand, price };
}

function loadFromDb(root) {
  const els = getElements(root);
  if (!els.textarea) return;

  const flight = flightCode(els);
  const saved = getSalesSeries(flight);
  els.textarea.value = (saved.length >= 3 ? saved : TEST_SERIES).join(", ");
  buildForecast(root);
}

async function saveManualPrice(root) {
  const els = getElements(root);
  if (!els.manualPrice) return;

  if (getCurrentRole() === "manager") {
    alert("Роль «Менеджер по продажам» не может изменять цену.");
    return;
  }

  const price = Number(String(els.manualPrice.value).replace(",", "."));
  if (!Number.isFinite(price) || price <= 0) {
    alert("Введите корректную цену.");
    return;
  }
  if (price < MIN_PRICE || price > MAX_PRICE) {
    alert(`Цена должна быть в диапазоне ${MIN_PRICE}–${MAX_PRICE} ₽.`);
    return;
  }

  try {
    await savePriceEntry(price, {
      status: "corrected",
      flight: flightCode(els),
      comment: "Решение аналитика",
    });
  } catch (error) {
    console.error(error);
    alert(`Не удалось сохранить цену: ${error.message}`);
    return;
  }

  renderPrice(els, price, "Скорректирована вручную");
}

// Список рейсов для селектора берём из БД
function fillFlightOptions(select, flights) {
  if (!select || flights.length === 0) return;
  select.innerHTML = flights
    .map(
      (flight) =>
        `<option value="${flight.code}">${flight.code} (${flight.route})</option>`,
    )
    .join("");
}

function applyFlight(els) {
  const flight = flightCode(els);
  const saved = getSalesSeries(flight);
  if (els.textarea) els.textarea.value = saved.join(", ");

  const info = getFlights().find((item) => item.code === flight);
  if (info && els.capacityInput) els.capacityInput.value = info.capacity;

  plotGraphEmpty();
}

export function initAnalytics() {
  const root = document.getElementById("analytics");
  if (!root) return;

  const els = getElements(root);
  els.buildButton = root.querySelector("#param .card-button");

  fillFlightOptions(els.flightSelect, getFlights());
  applyFlight(els);

  els.flightSelect?.addEventListener("change", () => applyFlight(els));
  els.buildButton?.addEventListener("click", () => buildForecast(root));
  root
    .querySelector("#load-from-db")
    ?.addEventListener("click", () => loadFromDb(root));
  els.saveButton?.addEventListener("click", () => saveManualPrice(root));
}
