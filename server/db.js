// PostgreSQL-хранилище (PGlite — PostgreSQL, собранный в WebAssembly).
// Данные лежат в папке server/data, схема совместима с обычным PostgreSQL.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
export const db = new PGlite(path.join(here, "data"));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS role (
  role_code         TEXT PRIMARY KEY,
  role_name         TEXT NOT NULL,
  can_edit_price    BOOLEAN NOT NULL DEFAULT FALSE,
  can_approve       BOOLEAN NOT NULL DEFAULT FALSE,
  can_manage_flights BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS flight (
  flight_code TEXT PRIMARY KEY,
  route       TEXT NOT NULL,
  departure   TIMESTAMP NOT NULL,
  capacity    INTEGER NOT NULL CHECK (capacity > 0)
);

CREATE TABLE IF NOT EXISTS sales_history (
  id          SERIAL PRIMARY KEY,
  flight_code TEXT NOT NULL REFERENCES flight(flight_code) ON DELETE CASCADE,
  period_no   INTEGER NOT NULL,
  sold_count  INTEGER NOT NULL CHECK (sold_count >= 0),
  sold_out    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMP NOT NULL DEFAULT now(),
  UNIQUE (flight_code, period_no)
);

CREATE TABLE IF NOT EXISTS price_history (
  id          SERIAL PRIMARY KEY,
  flight_code TEXT REFERENCES flight(flight_code) ON DELETE SET NULL,
  price       NUMERIC(10, 2) NOT NULL CHECK (price > 0),
  status      TEXT NOT NULL CHECK (status IN ('recommended', 'corrected', 'approved')),
  comment     TEXT,
  changed_at  TIMESTAMP NOT NULL DEFAULT now(),
  role_code   TEXT REFERENCES role(role_code)
);

CREATE INDEX IF NOT EXISTS idx_price_history_flight ON price_history (flight_code);
CREATE INDEX IF NOT EXISTS idx_price_history_changed ON price_history (changed_at DESC);
`;

const ROLES = [
  ["analyst", "Аналитик", true, false, true],
  ["head", "Руководитель отдела продаж", true, true, false],
  ["manager", "Менеджер по продажам", false, false, false],
];

const FLIGHTS = [
  ["SU-1573", "Москва — Санкт-Петербург", "2025-03-15 08:40", 158],
  ["SU-1326", "Москва — Сочи", "2025-03-15 10:15", 180],
  ["SU-1402", "Москва — Казань", "2025-03-15 12:05", 164],
  ["SU-1188", "Санкт-Петербург — Москва", "2025-03-15 13:30", 158],
  ["SU-1701", "Москва — Екатеринбург", "2025-03-15 15:50", 176],
  ["SU-1245", "Москва — Новосибирск", "2025-03-15 18:20", 186],
  ["SU-1610", "Москва — Калининград", "2025-03-15 19:45", 132],
  ["SU-1458", "Москва — Краснодар", "2025-03-16 06:55", 164],
  ["SU-1093", "Москва — Мурманск", "2025-03-16 08:10", 120],
  ["SU-1732", "Москва — Владивосток", "2025-03-16 11:35", 204],
  ["SU-1367", "Москва — Иркутск", "2025-03-16 14:00", 176],
  ["SU-1511", "Москва — Уфа", "2025-03-16 16:25", 158],
  ["SU-1289", "Москва — Самара", "2025-03-16 17:40", 164],
  ["SU-1644", "Санкт-Петербург — Сочи", "2025-03-16 19:15", 180],
  ["SU-1198", "Москва — Ростов-на-Дону", "2025-03-17 07:00", 158],
  ["SU-1475", "Москва — Волгоград", "2025-03-17 09:30", 132],
];

export async function initDb() {
  await db.exec(SCHEMA);

  // Пишем даты в часовом поясе компьютера, а не в UTC (иначе журнал отстаёт
  // на величину смещения зоны, например на 12 часов)
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (/^[A-Za-z0-9_+\-/]+$/.test(timeZone)) {
    await db.exec(`SET TIME ZONE '${timeZone}'`);
    console.log("Часовой пояс базы:", timeZone);
  }

  // Миграция для баз, созданных до появления управления рейсами
  await db.exec(
    "ALTER TABLE role ADD COLUMN IF NOT EXISTS can_manage_flights BOOLEAN NOT NULL DEFAULT FALSE",
  );

  // Приводим ранее созданные коды рейсов к виду SU-1233 (без пробелов)
  try {
    await db.exec(`
      UPDATE flight
         SET flight_code = upper(regexp_replace(flight_code, '\\s+', '', 'g'))
       WHERE flight_code <> upper(regexp_replace(flight_code, '\\s+', '', 'g'));
    `);
  } catch (error) {
    console.warn("Не удалось нормализовать коды рейсов:", error.message);
  }

  // Если база пережила аварийное завершение, счётчики SERIAL могут отстать от
  // таблиц — выравниваем их, иначе INSERT падает на дубликате первичного ключа.
  await db.exec(`
    SELECT setval(
      pg_get_serial_sequence('sales_history', 'id'),
      COALESCE((SELECT MAX(id) FROM sales_history), 0) + 1,
      false
    );
    SELECT setval(
      pg_get_serial_sequence('price_history', 'id'),
      COALESCE((SELECT MAX(id) FROM price_history), 0) + 1,
      false
    );
  `);

  for (const role of ROLES) {
    await db.query(
      `INSERT INTO role (role_code, role_name, can_edit_price, can_approve, can_manage_flights)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (role_code) DO UPDATE SET
         role_name = EXCLUDED.role_name,
         can_edit_price = EXCLUDED.can_edit_price,
         can_approve = EXCLUDED.can_approve,
         can_manage_flights = EXCLUDED.can_manage_flights`,
      role,
    );
  }

  // Роль «Администратор БД» больше не используется: базу редактирует аналитик
  await db.query("DELETE FROM role WHERE role_code = 'admin'");

  // Единые формулировки в основании записи: кто именно изменил цену
  await db.exec(`
    UPDATE price_history
       SET comment = 'Скорректировано аналитиком'
     WHERE comment = 'Решение аналитика';
    UPDATE price_history
       SET comment = 'Утверждено руководителем отдела продаж'
     WHERE comment = 'утверждено руководителем';
  `);

  const { rows: flightRows } = await db.query("SELECT COUNT(*)::int AS count FROM flight");
  if (flightRows[0].count === 0) {
    for (const flight of FLIGHTS) {
      await db.query(
        "INSERT INTO flight (flight_code, route, departure, capacity) VALUES ($1, $2, $3, $4)",
        flight,
      );
    }
  }
}
