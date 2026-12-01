import { getPriceHistory, PRICE_STATUS_LABELS } from "./pricing.js";
import { getLastForecast } from "./dashboard.js";
import { getFlights } from "./api.js";
import { buildXlsx, downloadBlob, printPdf } from "./export.js";

const HEADER = ["Дата", "Рейс", "Показатель", "Значение"];
const DEFAULT_FROM = "2025-03-01";
const DEFAULT_TO = "2025-03-17";

let currentRows = [];

// "01.11.2026, 17:20:31" -> Date
function parseDate(text) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(String(text || ""));
  if (!match) return null;
  return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function formatMoney(value) {
  return `${Math.round(Number(value)).toLocaleString("ru-RU")} ₽`;
}

function pluralRows(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} строка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} строки`;
  }
  return `${count} строк`;
}

function getControls() {
  return {
    type: document.getElementById("report-type")?.value || "forecast",
    flight: document.getElementById("report-flight")?.value || "",
    from: document.getElementById("report-from")?.value || "",
    to: document.getElementById("report-to")?.value || "",
    previewBody: document.querySelector("#report-preview tbody"),
    rowsCount: document.getElementById("report-rows-count"),
  };
}

// "2026-11-23" -> Date в локальной зоне (без сдвига UTC)
function parseInputDate(value, endOfDay) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
  if (!match) return null;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  ];
  return endOfDay
    ? new Date(year, month, day, 23, 59, 59, 999)
    : new Date(year, month, day);
}

function filterHistory(entries, controls) {
  const from = parseInputDate(controls.from, false);
  const to = parseInputDate(controls.to, true);

  return entries.filter((entry) => {
    if (controls.flight && entry.flight !== controls.flight) return false;
    const date = parseDate(entry.date);
    if (!date) return false;
    if (from && date < from) return false;
    if (to && date > to) return false;
    return true;
  });
}

function buildRows(type, controls) {
  const history = filterHistory(getPriceHistory(), controls);

  if (type === "forecast") {
    const forecast = getLastForecast();
    if (!forecast || forecast.values.length === 0) {
      return [];
    }
    if (controls.flight && forecast.flight !== controls.flight) return [];

    return forecast.values.map((point) => [
      "—",
      forecast.flight || "—",
      `Прогноз, t = ${point.t}`,
      point.value.toFixed(1),
    ]);
  }

  if (type === "prices") {
    return history.map((entry) => [
      entry.date,
      entry.flight || "—",
      PRICE_STATUS_LABELS[entry.status] || "Цена",
      formatMoney(entry.price),
    ]);
  }

  if (type === "summary") {
    const byFlight = new Map();
    history.forEach((entry) => {
      const key = entry.flight || "—";
      const item = byFlight.get(key) || { count: 0, sum: 0 };
      item.count += 1;
      item.sum += Number(entry.price) || 0;
      byFlight.set(key, item);
    });

    return [...byFlight.entries()].map(([flight, item]) => [
      "—",
      flight,
      `Записей / средняя цена`,
      `${item.count} / ${formatMoney(item.sum / item.count)}`,
    ]);
  }

  return history.map((entry) => [
    entry.date,
    entry.flight || "—",
    "Цена, ₽",
    formatMoney(entry.price),
  ]);
}

export function renderReportPreview() {
  const controls = getControls();
  if (!controls.previewBody) return;

  currentRows = buildRows(controls.type, controls);

  if (currentRows.length === 0) {
    controls.previewBody.innerHTML =
      '<tr><td colspan="4" class="hint">Нет данных за выбранный период.</td></tr>';
  } else {
    controls.previewBody.innerHTML = currentRows
      .map(
        (row) =>
          `<tr><td>${row[0]}</td><td>${row[1]}</td><td>${row[2]}</td><td class="num">${row[3]}</td></tr>`,
      )
      .join("");
  }

  if (controls.rowsCount) {
    controls.rowsCount.textContent = pluralRows(currentRows.length);
  }
}

function escapeCsv(value) {
  const text = String(value ?? "");
  return /[;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function downloadReport() {
  const controls = getControls();
  if (currentRows.length === 0) {
    alert("Нет данных для отчёта за выбранный период.");
    return;
  }

  const format = document.getElementById("report-format")?.value || "csv";
  const stamp = new Date().toISOString().slice(0, 10);
  const baseName = `report_${controls.type}_${stamp}`;
  const rows = [HEADER, ...currentRows];

  if (format === "xlsx") {
    downloadBlob(buildXlsx(rows, "Отчёт"), `${baseName}.xlsx`);
    alert("Отчёт сформирован");
    return;
  }

  if (format === "pdf") {
    const opened = printPdf(rows, "Отчёт СПСА");
    if (!opened) {
      alert("Браузер заблокировал окно печати — разрешите всплывающие окна.");
    }
    return;
  }

  const csv =
    "\uFEFF" + rows.map((row) => row.map(escapeCsv).join(";")).join("\r\n");
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8;" }), `${baseName}.csv`);
  alert("Отчёт сформирован");
}

function isoDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

// Подставляем в фильтр период, за который реально есть записи.
function fitPeriodToData() {
  const dates = getPriceHistory()
    .map((entry) => parseDate(entry.date))
    .filter(Boolean);
  if (dates.length === 0) return;

  const fromInput = document.getElementById("report-from");
  const toInput = document.getElementById("report-to");
  const min = new Date(Math.min(...dates));
  const max = new Date(Math.max(...dates));
  if (fromInput) fromInput.value = isoDate(min);
  if (toInput) toInput.value = isoDate(max);
}

// Если период не трогали руками, подставляем реальный диапазон данных.
function maybeFitPeriod() {
  const from = document.getElementById("report-from");
  const to = document.getElementById("report-to");
  if (!from || !to) return;
  if (from.value !== DEFAULT_FROM || to.value !== DEFAULT_TO) return;
  fitPeriodToData();
}

// Список рейсов в фильтре берём из БД: новые появляются, удалённые исчезают
function fillFlightOptions() {
  const select = document.getElementById("report-flight");
  if (!select) return;

  const current = select.value;
  const flights = getFlights();

  select.innerHTML =
    '<option value="">Все рейсы</option>' +
    flights.map((flight) => `<option>${flight.code}</option>`).join("");

  if (current && flights.some((flight) => flight.code === current)) {
    select.value = current;
  }
}

export function initReports() {
  const controls = getControls();
  if (!controls.previewBody) return;

  fillFlightOptions();

  ["report-type", "report-flight", "report-from", "report-to"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", renderReportPreview);
  });
  document
    .getElementById("download-report")
    ?.addEventListener("click", downloadReport);

  const refresh = () => {
    maybeFitPeriod();
    renderReportPreview();
  };

  document.addEventListener("forecast:updated", refresh);
  document.addEventListener("pricehistory:changed", refresh);
  document.addEventListener("flights:changed", () => {
    fillFlightOptions();
    refresh();
  });

  maybeFitPeriod();
  renderReportPreview();
}
