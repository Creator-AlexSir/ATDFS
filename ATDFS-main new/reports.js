import { getPriceHistory, PRICE_STATUS_LABELS } from "./pricing.js";
import { getLastForecast } from "./dashboard.js";
import { getFlights, getSalesSeries } from "./api.js";
import { buildXlsx, downloadBlob, printPdf } from "./export.js";

const DEFAULT_FROM = "2025-03-01";
const DEFAULT_TO = "2025-03-17";

const REPORTS = {
  summary: {
    title: "Сводка по рейсам",
    description:
      "Все рейсы: сколько периодов истории сохранено, средние продажи и последняя цена. Период дат не применяется.",
    headers: [
      "Рейс",
      "Маршрут",
      "Периодов",
      "Средние продажи",
      "Последняя цена",
      "Статус цены",
    ],
    usesDates: false,
    usesFlightFilter: true,
  },
  prices: {
    title: "История цен",
    description:
      "Все изменения цены за выбранный период: когда, по какому рейсу, кто изменил и с каким обоснованием.",
    headers: ["Дата", "Рейс", "Цена", "Статус", "Основание"],
    usesDates: true,
    usesFlightFilter: true,
  },
  forecast: {
    title: "Прогноз",
    description:
      "Точки последнего построенного прогноза: модель, номер периода, значение и точность. Сначала постройте прогноз на вкладке «Аналитика».",
    headers: ["Рейс", "Модель", "Точка", "Прогноз, шт", "MAPE"],
    usesDates: false,
    usesFlightFilter: true,
  },
};

let currentType = "summary";
let currentHeader = REPORTS.summary.headers;
let currentRows = [];

// "01.11.2026, 17:20:31" -> Date
function parseDate(text) {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(String(text || ""));
  if (!match) return null;
  return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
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

function formatMoney(value) {
  return `${Math.round(Number(value)).toLocaleString("ru-RU")} ₽`;
}

function pluralRows(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} строка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} строки`;
  return `${count} строк`;
}

function getControls() {
  return {
    type: document.getElementById("report-type")?.value || "summary",
    flight: document.getElementById("report-flight")?.value || "",
    from: document.getElementById("report-from")?.value || "",
    to: document.getElementById("report-to")?.value || "",
    format: document.getElementById("report-format")?.value || "csv",
    description: document.getElementById("report-description"),
    preview: document.getElementById("report-preview"),
    rowsCount: document.getElementById("report-rows-count"),
  };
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

function buildSummary(controls) {
  const prices = getPriceHistory();

  return getFlights()
    .filter((flight) => !controls.flight || flight.code === controls.flight)
    .map((flight) => {
      const series = getSalesSeries(flight.code);
      const average = series.length
        ? (series.reduce((sum, value) => sum + Number(value || 0), 0) / series.length).toFixed(1)
        : "—";
      const last = prices.find((entry) => entry.flight === flight.code);

      return [
        flight.code,
        flight.route,
        String(series.length),
        average,
        last ? formatMoney(last.price) : "—",
        last ? PRICE_STATUS_LABELS[last.status] || last.status : "нет цены",
      ];
    });
}

function buildPrices(controls) {
  return filterHistory(getPriceHistory(), controls).map((entry) => [
    entry.date,
    entry.flight || "—",
    formatMoney(entry.price),
    PRICE_STATUS_LABELS[entry.status] || entry.status,
    entry.comment || "—",
  ]);
}

function buildForecast(controls) {
  const forecast = getLastForecast();
  if (!forecast || !forecast.values || forecast.values.length === 0) return [];
  if (controls.flight && forecast.flight !== controls.flight) return [];

  const mape = forecast.mape === null || forecast.mape === undefined
    ? "—"
    : `${forecast.mape.toFixed(1)}%`;

  return forecast.values.map((point) => [
    forecast.flight || "—",
    forecast.model || "—",
    `t = ${point.t}`,
    point.value.toFixed(1),
    mape,
  ]);
}

function buildReport(controls) {
  if (controls.type === "prices") return buildPrices(controls);
  if (controls.type === "forecast") return buildForecast(controls);
  return buildSummary(controls);
}

export function renderReportPreview() {
  const controls = getControls();
  if (!controls.preview) return;

  currentType = REPORTS[controls.type] ? controls.type : "summary";
  const meta = REPORTS[currentType];
  currentHeader = meta.headers;
  currentRows = buildReport({ ...controls, type: currentType });

  if (controls.description) {
    controls.description.textContent = meta.description;
  }

  const thead = controls.preview.querySelector("thead");
  const tbody = controls.preview.querySelector("tbody");

  thead.innerHTML = `<tr>${currentHeader.map((title) => `<th>${title}</th>`).join("")}</tr>`;

  if (currentRows.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${currentHeader.length}" class="hint">${
      currentType === "forecast"
        ? "Прогноз ещё не построен — откройте «Аналитику» и нажмите «Построить прогноз»."
        : "Нет данных за выбранный период."
    }</td></tr>`;
  } else {
    tbody.innerHTML = currentRows
      .map(
        (row) =>
          `<tr>${row
            .map(
              (value, index) =>
                `<td${index === row.length - 1 ? ' class="num"' : ""}>${value}</td>`,
            )
            .join("")}</tr>`,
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

  const stamp = new Date().toISOString().slice(0, 10);
  const baseName = `report_${currentType}_${stamp}`;
  const rows = [currentHeader, ...currentRows];

  if (controls.format === "xlsx") {
    downloadBlob(buildXlsx(rows, REPORTS[currentType].title), `${baseName}.xlsx`);
    alert("Отчёт сформирован");
    return;
  }

  if (controls.format === "pdf") {
    const opened = printPdf(rows, REPORTS[currentType].title);
    if (!opened) {
      alert("Браузер заблокировал окно печати — разрешите всплывающие окна.");
    }
    return;
  }

  const csv = "\uFEFF" + rows.map((row) => row.map(escapeCsv).join(";")).join("\r\n");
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

// Период дат нужен только отчёту по истории цен — остальным он не мешает
function syncDateInputs() {
  const type = document.getElementById("report-type")?.value || "summary";
  const meta = REPORTS[type] || REPORTS.summary;
  const disabled = !meta.usesDates;

  ["report-from", "report-to"].forEach((id) => {
    const input = document.getElementById(id);
    if (input) input.disabled = disabled;
  });
}

export function initReports() {
  const controls = getControls();
  if (!controls.preview) return;

  fillFlightOptions();

  ["report-type", "report-flight", "report-from", "report-to"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      syncDateInputs();
      renderReportPreview();
    });
  });
  document.getElementById("download-report")?.addEventListener("click", downloadReport);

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
  document.addEventListener("sales:changed", refresh);

  syncDateInputs();
  maybeFitPeriod();
  renderReportPreview();
}
