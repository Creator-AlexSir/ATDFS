import {
  convertToRawFormula,
  extractIndicesFromRaw,
  estimateCoefficientsFromData,
  calculateModel,
  calculateMape,
} from "./math.js";
import { plotGraph, plotGraphEmpty } from "./chart.js";
import { calculateRecommendedPrice, savePriceEntry } from "./pricing.js";
import { isValidCapacity } from "./validation.js";
import { can } from "./auth.js";
import {
  getFlights,
  getPrices,
  getSalesSeries,
  saveSalesSeries,
  approvePrice,
} from "./api.js";
import { createSeriesEditor } from "./series-editor.js";
import { importSeriesFromFile } from "./import-data.js";

// Демо-параметры цены (базовая цена билета и допустимый коридор)
const BASE_PRICE = 10000;
const MIN_PRICE = 9000;
const MAX_PRICE = 11000;
const AUTO_MODEL = "auto";
const PERSIST_DELAY = 1500;

// Модели тренда: формула должна быть линейна по коэффициентам (МНК)
const MODELS = [
  { key: "linear", title: "Линейный тренд", formula: "a0 + a1*t" },
  { key: "poly", title: "Полином 2-й степени", formula: "a0 + a1*t + a2*t^2" },
  { key: "sqrt", title: "Степенная (√t)", formula: "a0 + a1*sqrt(t)" },
];

let lastForecast = null;
let analyticsEditor = null;
let previewTimer = null;
let persistTimer = null;
let userChangedInput = false;
let lastPersisted = { flight: "", price: 0 };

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

function getElements(root) {
  return {
    flightSelect: root.querySelector("#flight-select"),
    formulaSelect: root.querySelector("#formula-select"),
    horizonInput: root.querySelector("#horizon-input"),
    capacityInput: root.querySelector("#capacity-input"),
    saveButton: root.querySelector("#save-price"),
    resultsBody: root.querySelector("#results-body"),
    compareBox: root.querySelector("#model-compare"),
    priceValue: root.querySelector("#price-value"),
    priceStatus: root.querySelector("#price-status"),
    manualPrice: root.querySelector("#manual-price"),
    seriesToggle: root.querySelector("#series-toggle"),
    seriesBody: root.querySelector("#series-card-body"),
  };
}

function flightCode(els) {
  return els.flightSelect ? String(els.flightSelect.value).trim() : "";
}

// "x[t] = a0 + a1*t (Линейный тренд)" -> { formula, title }
function selectedModel(select) {
  if (!select) return MODELS[0];
  if (select.value === AUTO_MODEL) return null;

  const text = select.value;
  const parts = text.split("=");
  const formula = parts.length > 1
    ? parts.slice(1).join("=").replace(/\s*\([^)]*\)\s*$/, "").trim()
    : text.trim();

  const preset = MODELS.find((model) => model.formula === formula);
  return preset || { key: "custom", title: formula, formula };
}

// Расчёт для одной модели
function computeModel(history, model, horizon) {
  const rawFormula = convertToRawFormula(model.formula);
  const indices = extractIndicesFromRaw(rawFormula);
  if (!rawFormula || indices.length === 0) return null;

  const coeffs = estimateCoefficientsFromData(rawFormula, indices, history);
  if (!coeffs) return null;

  const fullSeries = calculateModel(rawFormula, indices, coeffs, history.length + horizon);
  const fitted = fullSeries.slice(0, history.length);
  const forecast = fullSeries.slice(history.length);
  const mape = calculateMape(history, fitted);

  return { model, rawFormula, indices, coeffs, fitted, forecast, mape };
}

// Лучшая модель — та, у которой минимальная средняя относительная ошибка (MAPE)
function pickModel(select, history, horizon) {
  const selected = selectedModel(select);
  if (selected) {
    const result = computeModel(history, selected, horizon);
    return { result, results: result ? [result] : [], auto: false };
  }

  const results = MODELS
    .map((model) => computeModel(history, model, horizon))
    .filter(Boolean)
    .sort((a, b) => (a.mape ?? Infinity) - (b.mape ?? Infinity));

  return { result: results[0] || null, results, auto: true };
}

function renderResults(els, result) {
  if (!els.resultsBody || !result) return;

  const rows = result.indices.map((idx) => {
    const value = Number(result.coeffs[`a${idx}`]) || 0;
    return (
      `<tr><td>Коэффициент α${subscript(idx)}</td>` +
      `<td class="num">${value.toFixed(4)}</td></tr>`
    );
  });

  const mape = result.mape;
  if (mape !== null && mape !== undefined) {
    const ok = mape <= 10;
    rows.push(
      `<tr><td>MAPE (точность)</td>` +
        `<td class="num${ok ? " text-success" : ""}">${mape.toFixed(1)}% (норма ≤ 10%)</td></tr>`,
    );
  } else {
    rows.push('<tr><td>MAPE (точность)</td><td class="num">—</td></tr>');
  }

  els.resultsBody.innerHTML = rows.join("");
}

function renderCompare(els, results, bestKey) {
  if (!els.compareBox) return;

  if (!results || results.length < 2) {
    els.compareBox.classList.add("hidden");
    els.compareBox.innerHTML = "";
    return;
  }

  const rows = results
    .map((item) => {
      const mape = item.mape === null || item.mape === undefined ? "—" : `${item.mape.toFixed(1)}%`;
      const isBest = item.model.key === bestKey;
      return (
        `<tr class="${isBest ? "model-best" : ""}">` +
        `<td>${item.model.title}</td><td class="num">${mape}</td>` +
        `<td>${isBest ? "выбрана" : ""}</td></tr>`
      );
    })
    .join("");

  els.compareBox.classList.remove("hidden");
  els.compareBox.innerHTML =
    `<div class="compare-title">Сравнение моделей по MAPE (выбрана с наименьшей ошибкой)</div>` +
    `<table class="data-table compare-table"><tbody>${rows}</tbody></table>`;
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

// Рекомендованную цену пишем в журнал автоматически, но только после того,
// как пользователь что-то изменил, и с задержкой — чтобы не писать на каждый символ
function schedulePricePersist(result) {
  clearTimeout(persistTimer);
  if (!can("editPrice") || !userChangedInput || !result) return;

  persistTimer = setTimeout(async () => {
    const flight = result.flight;
    if (lastPersisted.flight === flight && lastPersisted.price === result.price) return;

    try {
      await savePriceEntry(result.price, {
        status: "recommended",
        flight,
        comment:
          `Прогноз (${result.result.model.title})` +
          `, MAPE ${result.result.mape === null ? "—" : result.result.mape.toFixed(1) + "%"}`,
      });
      lastPersisted = { flight, price: result.price };
    } catch (error) {
      console.warn("Не удалось сохранить рекомендованную цену:", error.message);
    }
  }, PERSIST_DELAY);
}

// Пересчёт без записи ряда в БД: график, коэффициенты, цена
function updatePreview(root) {
  const els = getElements(root);
  const history = analyticsEditor ? analyticsEditor.getSeries() : [];

  if (history.length < 3) {
    plotGraphEmpty();
    return null;
  }
  if (!isValidCapacity(els.capacityInput?.value)) {
    plotGraphEmpty();
    return null;
  }

  const horizon = Math.max(1, parseInt(els.horizonInput?.value, 10) || 10);
  const capacity = parseInt(els.capacityInput.value, 10);
  const { result, results, auto } = pickModel(els.formulaSelect, history, horizon);

  if (!result) {
    plotGraphEmpty();
    return null;
  }

  plotGraph(history, result.forecast, history.length);
  renderResults(els, result);
  renderCompare(els, auto ? results : [], auto ? result.model.key : "");

  const demand = result.forecast.length ? Math.max(...result.forecast) : 0;
  const price = calculateRecommendedPrice(
    demand,
    capacity,
    BASE_PRICE,
    MIN_PRICE,
    MAX_PRICE,
  );

  renderPrice(els, price, demandStatusText(demand, capacity));

  lastForecast = {
    flight: flightCode(els),
    values: result.forecast.map((value, i) => ({
      t: history.length + i,
      value,
    })),
    model: result.model.title,
    mape: result.mape,
  };

  document.dispatchEvent(new CustomEvent("forecast:updated"));

  const preview = { result, demand, price, history, capacity, flight: flightCode(els) };
  schedulePricePersist(preview);
  return preview;
}

function schedulePreview(root) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => updatePreview(root), 300);
}

// Импорт ряда продаж из XLSX/CSV: сразу показываем на графике
async function importAnalyticsSeries(root, file) {
  if (!can("editSales")) {
    alert("У текущей роли нет прав на изменение истории продаж.");
    return;
  }

  try {
    const values = await importSeriesFromFile(file);
    userChangedInput = true;
    analyticsEditor.setSeries(values);
    updatePreview(root);
    alert(
      `Загружено значений: ${values.length}.\n` +
        "Проверьте график и нажмите «Сохранить ряд в БД», чтобы записать в базу.",
    );
  } catch (error) {
    alert(`Не удалось прочитать файл: ${error.message}`);
  }
}

function markChangedAndPreview(root) {
  userChangedInput = true;
  schedulePreview(root);
}

async function saveSeriesToDb(root, values) {
  const els = getElements(root);
  if (!analyticsEditor) return;

  if (!can("editSales")) {
    alert("У текущей роли нет прав на изменение истории продаж.");
    return;
  }

  const series = Array.isArray(values) ? values : analyticsEditor.getSeries();
  if (series.length < 3) {
    alert("Нужно минимум 3 периода истории продаж.");
    return;
  }

  try {
    await saveSalesSeries(flightCode(els), series);
    analyticsEditor.setSeries(series, { silent: true });
    alert("История продаж сохранена в БД.");
  } catch (error) {
    alert(`Не удалось сохранить ряд: ${error.message}`);
  }
}

async function saveManualPrice(root) {
  const els = getElements(root);
  if (!els.manualPrice) return;

  if (!can("editPrice")) {
    alert("У текущей роли нет прав на изменение цены.");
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
      comment: "Скорректировано аналитиком",
    });
  } catch (error) {
    console.error(error);
    alert(`Не удалось сохранить цену: ${error.message}`);
    return;
  }

  renderPrice(els, price, "Скорректирована вручную");
}

async function approveCurrentPrice(root) {
  if (!can("approve")) {
    alert("Утверждать цену может только руководитель отдела продаж.");
    return;
  }

  const els = getElements(root);
  const flight = flightCode(els);
  const last = getPrices().find((entry) => entry.flight === flight);

  if (!last) {
    alert(`По рейсу ${flight} нет рассчитанной цены — сначала выберите рейс заново.`);
    return;
  }

  try {
    await approvePrice(last.id, "Утверждено руководителем отдела продаж");
    renderPrice(els, last.price, "Утверждена");
    document.dispatchEvent(new CustomEvent("pricehistory:changed"));
    alert(`Цена ${formatMoney(last.price)} по рейсу ${last.flight || flight} утверждена.`);
  } catch (error) {
    alert(`Не удалось утвердить цену: ${error.message}`);
  }
}

function fillFlightOptions(select, flights) {
  if (!select || flights.length === 0) return;
  select.innerHTML = flights
    .map(
      (flight) =>
        `<option value="${flight.code}">${flight.code} (${flight.route})</option>`,
    )
    .join("");
}

function applyFlight(root) {
  const els = getElements(root);
  const flight = flightCode(els);
  const saved = getSalesSeries(flight);

  if (analyticsEditor) analyticsEditor.setSeries(saved, { silent: true });

  const info = getFlights().find((item) => item.code === flight);
  if (info && els.capacityInput) els.capacityInput.value = info.capacity;

  userChangedInput = false;
  updatePreview(root);
}

function bindSeriesToggle(root) {
  const els = getElements(root);
  if (!els.seriesToggle || !els.seriesBody) return;

  els.seriesToggle.addEventListener("change", () => {
    els.seriesBody.classList.toggle("hidden", !els.seriesToggle.checked);
  });
}

export function initAnalytics() {
  const root = document.getElementById("analytics");
  if (!root) return;

  const els = getElements(root);
  const mount = root.querySelector("#series-editor");

  analyticsEditor = createSeriesEditor({
    onChange: () => markChangedAndPreview(root),
    onSave: (values) => saveSeriesToDb(root, values),
    onImport: (file) => importAnalyticsSeries(root, file),
  });
  analyticsEditor.mount(mount);
  analyticsEditor.setReadOnly(!can("editSales"));

  fillFlightOptions(els.flightSelect, getFlights());
  applyFlight(root);
  bindSeriesToggle(root);

  els.flightSelect?.addEventListener("change", () => applyFlight(root));
  els.formulaSelect?.addEventListener("change", () => markChangedAndPreview(root));
  els.horizonInput?.addEventListener("input", () => markChangedAndPreview(root));
  els.capacityInput?.addEventListener("input", () => markChangedAndPreview(root));
  els.saveButton?.addEventListener("click", () => saveManualPrice(root));
  root
    .querySelector("#approve-price")
    ?.addEventListener("click", () => approveCurrentPrice(root));

  document.addEventListener("role:changed", () => {
    analyticsEditor?.setReadOnly(!can("editSales"));
    applyFlight(root);
  });

  // После изменения справочника рейсов обновляем селектор и вместимость
  document.addEventListener("flights:changed", () => {
    const current = flightCode(els);
    fillFlightOptions(els.flightSelect, getFlights());

    if (getFlights().some((item) => item.code === current)) {
      els.flightSelect.value = current;
    } else if (els.flightSelect.options.length > 0) {
      els.flightSelect.selectedIndex = 0;
    }
    applyFlight(root);
  });
}
