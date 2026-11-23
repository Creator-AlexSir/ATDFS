// REST API поверх PostgreSQL-хранилища + раздача статики приложения.
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { db, initDb } from "./db.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.join(here, "..", "ATDFS-main new");
const PORT = Number(process.env.PORT) || 3000;

const app = express();
app.use(express.json());
app.use(express.static(APP_DIR));

const STATUSES = new Set(["recommended", "corrected", "approved"]);

// Корректная остановка: POST /api/shutdown (или npm run stop)
let httpServer = null;
async function shutdown(reason = "команда остановки") {
  console.log(`Остановка сервера (${reason})...`);
  try {
    if (httpServer) httpServer.close();
    await db.close();
  } catch (error) {
    console.error("Ошибка при закрытии БД:", error);
  } finally {
    process.exit(0);
  }
}

function formatDate(value) {
  const d = new Date(value);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

async function readPrices(limit = 100) {
  const { rows } = await db.query(
    `SELECT id, price, flight_code, status, comment, changed_at
       FROM price_history
      ORDER BY changed_at DESC, id DESC
      LIMIT $1`,
    [limit],
  );
  return rows.map((row) => ({
    id: row.id,
    price: Number(row.price),
    flight: row.flight_code || "",
    status: row.status,
    comment: row.comment || "",
    date: formatDate(row.changed_at),
  }));
}

async function readSales() {
  const { rows } = await db.query(
    "SELECT flight_code, sold_count FROM sales_history ORDER BY flight_code, period_no",
  );
  const sales = {};
  for (const row of rows) {
    if (!sales[row.flight_code]) sales[row.flight_code] = [];
    sales[row.flight_code].push(Number(row.sold_count));
  }
  return sales;
}

app.get("/api/health", async (_req, res) => {
  const { rows } = await db.query("SELECT version() AS version");
  res.json({ ok: true, engine: rows[0].version });
});

app.post("/api/shutdown", (_req, res) => {
  res.json({ ok: true, message: "Сервер останавливается" });
  setTimeout(() => shutdown("HTTP-запрос /api/shutdown"), 200);
});

app.get("/api/flights", async (_req, res) => {
  const { rows } = await db.query(
    `SELECT flight_code, route, departure, capacity FROM flight
      ORDER BY departure, flight_code`,
  );
  res.json(
    rows.map((row) => ({
      code: row.flight_code,
      route: row.route,
      departure: formatDate(row.departure),
      capacity: row.capacity,
    })),
  );
});

app.get("/api/prices", async (_req, res) => {
  res.json(await readPrices());
});

app.post("/api/prices", async (req, res) => {
  const { price, flight, status, comment } = req.body || {};
  const numericPrice = Number(price);

  if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
    return res.status(400).json({ error: "Цена должна быть положительным числом" });
  }
  if (!STATUSES.has(status)) {
    return res.status(400).json({ error: "Недопустимый статус цены" });
  }

  const { rows } = await db.query(
    `INSERT INTO price_history (flight_code, price, status, comment)
     VALUES ($1, $2, $3, $4)
     RETURNING id, price, flight_code, status, comment, changed_at`,
    [flight || null, numericPrice, status, comment || null],
  );

  const row = rows[0];
  res.status(201).json({
    id: row.id,
    price: Number(row.price),
    flight: row.flight_code || "",
    status: row.status,
    comment: row.comment || "",
    date: formatDate(row.changed_at),
  });
});

app.get("/api/sales/:flight", async (req, res) => {
  const { rows } = await db.query(
    "SELECT sold_count FROM sales_history WHERE flight_code = $1 ORDER BY period_no",
    [req.params.flight],
  );
  res.json(rows.map((row) => Number(row.sold_count)));
});

app.put("/api/sales/:flight", async (req, res) => {
  const values = (req.body || {}).values;
  if (!Array.isArray(values) || values.length < 3) {
    return res.status(400).json({ error: "Нужен ряд минимум из 3 чисел" });
  }

  const flight = req.params.flight;
  const { rows } = await db.query("SELECT 1 FROM flight WHERE flight_code = $1", [flight]);
  if (rows.length === 0) {
    return res.status(404).json({ error: "Рейс не найден" });
  }

  await db.query("DELETE FROM sales_history WHERE flight_code = $1", [flight]);
  for (let i = 0; i < values.length; i++) {
    await db.query(
      "INSERT INTO sales_history (flight_code, period_no, sold_count) VALUES ($1, $2, $3)",
      [flight, i, Math.max(0, Number(values[i]) || 0)],
    );
  }

  res.json({ ok: true, count: values.length });
});

app.get("/api/state", async (_req, res) => {
  const [{ rows: flights }, prices, sales] = await Promise.all([
    db.query(
      `SELECT flight_code, route, departure, capacity FROM flight
        ORDER BY departure, flight_code`,
    ),
    readPrices(),
    readSales(),
  ]);

  res.json({
    flights: flights.map((row) => ({
      code: row.flight_code,
      route: row.route,
      departure: formatDate(row.departure),
      capacity: row.capacity,
    })),
    prices,
    sales,
  });
});

initDb()
  .then(() => {
    httpServer = app.listen(PORT, () => {
      console.log(`СПСА: сервер запущен на http://localhost:${PORT}`);
      console.log(`Статика: ${APP_DIR}`);
      console.log("Остановить сервер: npm run stop (в другом окне) или Ctrl+C");
    });

    // Аккуратно закрываем БД по Ctrl+C, чтобы не повредить файлы базы
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.on(signal, () => shutdown("Ctrl+C"));
    }
  })
  .catch((error) => {
    console.error("Не удалось инициализировать БД:", error);
    process.exit(1);
  });
