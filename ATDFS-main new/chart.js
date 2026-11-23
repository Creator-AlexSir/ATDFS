// ==================== ОТРИСОВКА ГРАФИКА =====================
const PLOT_SELECTOR = "#plot-container";
const PLACEHOLDER_HTML =
  '<div class="chart-placeholder"><p>Введите данные и нажмите «Построить прогноз»</p></div>';

let lastDraw = null;
let resizeTimer = null;

function ensurePlaceholder() {
  const $plot = $(PLOT_SELECTOR);
  if ($plot.length && $plot.find(".chart-placeholder").length === 0) {
    $plot.append(PLACEHOLDER_HTML);
  }
}

function draw() {
  if (!lastDraw) return;

  const $plot = $(PLOT_SELECTOR);
  if (!$plot.length || $plot.width() === 0) return; // вкладка скрыта — перерисуем позже

  const { history, forecast, historyLength } = lastDraw;
  const datasets = [];

  if (Array.isArray(history) && history.length > 0) {
    datasets.push({
      label: "История",
      data: history.map((v, i) => [i, v]),
      color: "#2563c9",
      lines: { show: true, lineWidth: 2 },
      points: { show: true, radius: 3 },
    });
  }

  if (Array.isArray(forecast) && forecast.length > 0) {
    const data = [];

    // Соединяем прогноз с последней точкой истории, чтобы не было разрыва
    if (Array.isArray(history) && history.length > 0) {
      data.push([history.length - 1, history[history.length - 1]]);
    }
    forecast.forEach((value, i) => data.push([historyLength + i, value]));

    datasets.push({
      label: "Прогноз",
      data,
      color: "#f59e0b",
      lines: { show: true, lineWidth: 2 },
      points: { show: true, radius: 3 },
    });
  }

  if (datasets.length === 0) {
    plotGraphEmpty();
    return;
  }

  try {
    $.plot($plot, datasets, {
      grid: { hoverable: false, clickable: false, borderWidth: 0 },
      legend: { show: false },
      xaxis: { tickDecimals: 0 },
    });
    $plot.find(".chart-placeholder").hide();
  } catch (e) {
    console.warn(e);
  }
}

// history — фактические значения (история продаж),
// forecast — значения прогноза (без истории),
// historyLength — сколько точек относится к истории (для оси X).
export function plotGraph(history, forecast, historyLength = 0) {
  lastDraw = { history, forecast, historyLength };
  draw();
}

export function plotGraphEmpty() {
  lastDraw = null;
  const $plot = $(PLOT_SELECTOR);
  if (!$plot.length) return;

  $plot.find("canvas").remove();
  ensurePlaceholder();
  $plot.find(".chart-placeholder").show();
}

// Перерисовка при изменении размеров окна и при возврате на вкладку
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(draw, 150);
});

document.addEventListener("chart:relayout", draw);
