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
const FLIGHT_CODE_RE = /^[A-Z0-9]{2}-?[A-Z0-9]{1,6}$/;

// "su - 1233" -> "SU-1233": убираем пробелы и приводим к верхнему регистру
function normalizeFlightCode(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/\s+/g, "");
}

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

function pad(n) {
  return String(n).padStart(2, "0");
}

function formatDate(value) {
  const d = new Date(value);
  return (
    `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}, ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

// Значение для <input type="datetime-local">
function formatIso(value) {
  const d = new Date(value);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}

// Поддерживаем оба формата и храним локальное время без сдвига зоны:
// "2025-03-15T08:40" и "15.03.2025, 08:40" -> "2025-03-15 08:40:00"
function parseDeparture(value) {
  const text = String(value || "").trim();

  let m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(text);
  if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:00`;

  m = /^(\d{2})\.(\d{2})\.(\d{4})(?:[,\s]+(\d{2}):(\d{2}))?/.exec(text);
  if (m) {
    return `${m[3]}-${m[2]}-${m[1]} ${m[4] || "00"}:${m[5] || "00"}:00`;
  }

  return null;
}

async function getRole(roleCode) {
  const { rows } = await db.query(
    "SELECT role_code, can_edit_price, can_approve, can_manage_flights FROM role WHERE role_code = $1",
    [roleCode || ""],
  );
  return rows[0] || null;
}

// Проверка прав роли, возвращает false и отправляет 403, если права нет
async function denyIfNoRight(req, res, permission) {
  const role = await getRole(req.body?.role || req.query.role);
  if (!role || !role[permission]) {
    const names = {
      can_edit_price: "изменять данные",
      can_approve: "утверждать цену",
      can_manage_flights: "управлять справочником рейсов",
    };
    res.status(403).json({
      error: `Роль не может ${names[permission] || "выполнять это действие"}`,
    });
    return true;
  }
  return false;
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

function mapFlight(row) {
  return {
    code: row.flight_code,
    route: row.route,
    departure: formatDate(row.departure),
    departureIso: formatIso(row.departure),
    capacity: row.capacity,
  };
}

async function readFlights() {
  const { rows } = await db.query(
    `SELECT flight_code, route, departure, capacity FROM flight
      ORDER BY departure, flight_code`,
  );
  return rows.map(mapFlight);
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

// ---------------------------------------------------------------- рейсы
app.get("/api/flights", async (_req, res) => {
  res.json(await readFlights());
});

app.post("/api/flights", async (req, res) => {
  if (await denyIfNoRight(req, res, "can_manage_flights")) return;

  const { code, route, departure, capacity } = req.body || {};
  const flightCode = normalizeFlightCode(code);
  const capacityValue = Number(capacity);
  const departureValue = parseDeparture(departure);

  if (!flightCode) return res.status(400).json({ error: "Укажите номер рейса" });
  if (!FLIGHT_CODE_RE.test(flightCode)) {
    return res
      .status(400)
      .json({ error: "Номер рейса должен быть вида SU-1233 (латиница, цифры, дефис)" });
  }
  if (!String(route || "").trim()) return res.status(400).json({ error: "Укажите маршрут" });
  if (!departureValue) return res.status(400).json({ error: "Укажите дату и время вылета" });
  if (!Number.isInteger(capacityValue) || capacityValue <= 0) {
    return res.status(400).json({ error: "Вместимость должна быть целым числом больше нуля" });
  }

  const { rows: exists } = await db.query(
    "SELECT 1 FROM flight WHERE flight_code = $1",
    [flightCode],
  );
  if (exists.length > 0) {
    return res.status(409).json({ error: `Рейс ${flightCode} уже есть в справочнике` });
  }

  const { rows } = await db.query(
    `INSERT INTO flight (flight_code, route, departure, capacity)
     VALUES ($1, $2, $3, $4)
     RETURNING flight_code, route, departure, capacity`,
    [flightCode, String(route).trim(), departureValue, capacityValue],
  );
  res.status(201).json(mapFlight(rows[0]));
});

app.put("/api/flights/:code", async (req, res) => {
  if (await denyIfNoRight(req, res, "can_manage_flights")) return;

  const flightCode = normalizeFlightCode(req.params.code);
  const { route, departure, capacity } = req.body || {};
  const capacityValue = Number(capacity);
  const departureValue = parseDeparture(departure);

  if (!String(route || "").trim()) return res.status(400).json({ error: "Укажите маршрут" });
  if (!departureValue) return res.status(400).json({ error: "Укажите дату и время вылета" });
  if (!Number.isInteger(capacityValue) || capacityValue <= 0) {
    return res.status(400).json({ error: "Вместимость должна быть целым числом больше нуля" });
  }

  const { rows } = await db.query(
    `UPDATE flight SET route = $2, departure = $3, capacity = $4
      WHERE flight_code = $1
      RETURNING flight_code, route, departure, capacity`,
    [flightCode, String(route).trim(), departureValue, capacityValue],
  );
  if (rows.length === 0) return res.status(404).json({ error: "Рейс не найден" });

  res.json(mapFlight(rows[0]));
});

app.delete("/api/flights/:code", async (req, res) => {
  if (await denyIfNoRight(req, res, "can_manage_flights")) return;

  const { rows } = await db.query(
    "DELETE FROM flight WHERE flight_code = $1 RETURNING flight_code",
    [normalizeFlightCode(req.params.code)],
  );
  if (rows.length === 0) return res.status(404).json({ error: "Рейс не найден" });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- цены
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

  const permission = status === "approved" ? "can_approve" : "can_edit_price";
  if (await denyIfNoRight(req, res, permission)) return;

  // Не дублируем запись, если такая же цена с тем же статусом уже последняя по рейсу
  const { rows: same } = await db.query(
    `SELECT id, price, flight_code, status, comment, changed_at
       FROM price_history
      WHERE flight_code IS NOT DISTINCT FROM $1
        AND price = $2
        AND status = $3
      ORDER BY changed_at DESC, id DESC
      LIMIT 1`,
    [flight || null, numericPrice, status],
  );
  if (same.length > 0) {
    const row = same[0];
    return res.status(200).json({
      id: row.id,
      price: Number(row.price),
      flight: row.flight_code || "",
      status: row.status,
      comment: row.comment || "",
      date: formatDate(row.changed_at),
      duplicate: true,
    });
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

// Утверждение последней цены по рейсу
app.post("/api/prices/:id/approve", async (req, res) => {
  if (await denyIfNoRight(req, res, "can_approve")) return;

  const { rows: target } = await db.query(
    "SELECT price, flight_code FROM price_history WHERE id = $1",
    [req.params.id],
  );
  if (target.length === 0) return res.status(404).json({ error: "Запись не найдена" });

  // Такая же цена уже утверждена — вторую запись не создаём
  const { rows: same } = await db.query(
    `SELECT id, price, flight_code, status, comment, changed_at
       FROM price_history
      WHERE id <> $1
        AND flight_code IS NOT DISTINCT FROM $2
        AND price = $3
        AND status = 'approved'
      ORDER BY changed_at DESC, id DESC
      LIMIT 1`,
    [req.params.id, target[0].flight_code, target[0].price],
  );
  if (same.length > 0) {
    const row = same[0];
    await db.query("DELETE FROM price_history WHERE id = $1", [req.params.id]);
    return res.json({
      id: row.id,
      price: Number(row.price),
      flight: row.flight_code || "",
      status: row.status,
      comment: row.comment || "",
      date: formatDate(row.changed_at),
      duplicate: true,
    });
  }

  const { rows } = await db.query(
    `UPDATE price_history
        SET status = 'approved',
            comment = COALESCE($2, comment),
            changed_at = now()
      WHERE id = $1
      RETURNING id, price, flight_code, status, comment, changed_at`,
    [req.params.id, (req.body || {}).comment || "утверждено руководителем"],
  );
  if (rows.length === 0) return res.status(404).json({ error: "Запись не найдена" });

  const row = rows[0];
  res.json({
    id: row.id,
    price: Number(row.price),
    flight: row.flight_code || "",
    status: row.status,
    comment: row.comment || "",
    date: formatDate(row.changed_at),
  });
});

app.delete("/api/prices/:id", async (req, res) => {
  if (await denyIfNoRight(req, res, "can_manage_flights")) return;

  const { rows } = await db.query(
    "DELETE FROM price_history WHERE id = $1 RETURNING id",
    [req.params.id],
  );
  if (rows.length === 0) return res.status(404).json({ error: "Запись не найдена" });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- продажи
app.get("/api/sales/:flight", async (req, res) => {
  const { rows } = await db.query(
    "SELECT sold_count FROM sales_history WHERE flight_code = $1 ORDER BY period_no",
    [normalizeFlightCode(req.params.flight)],
  );
  res.json(rows.map((row) => Number(row.sold_count)));
});

app.put("/api/sales/:flight", async (req, res) => {
  if (await denyIfNoRight(req, res, "can_edit_price")) return;

  const values = (req.body || {}).values;
  if (!Array.isArray(values) || values.length < 3) {
    return res.status(400).json({ error: "Нужен ряд минимум из 3 чисел" });
  }

  const flight = normalizeFlightCode(req.params.flight);
  const { rows } = await db.query("SELECT 1 FROM flight WHERE flight_code = $1", [flight]);
  if (rows.length === 0) {
    return res.status(404).json({ error: "Рейс не найден" });
  }

  // Заменяем ряд целиком в одной транзакции: либо всё, либо ничего
  await db.transaction(async (tx) => {
    await tx.query("DELETE FROM sales_history WHERE flight_code = $1", [flight]);
    for (let i = 0; i < values.length; i++) {
      await tx.query(
        "INSERT INTO sales_history (flight_code, period_no, sold_count) VALUES ($1, $2, $3)",
        [flight, i, Math.max(0, Number(values[i]) || 0)],
      );
    }
  });

  res.json({ ok: true, count: values.length });
});

// ---------------------------------------------------------------- всё сразу
app.get("/api/state", async (_req, res) => {
  const [flights, prices, sales] = await Promise.all([
    readFlights(),
    readPrices(),
    readSales(),
  ]);
  res.json({ flights, prices, sales });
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
