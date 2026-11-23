// PostgreSQL-хранилище (PGlite — PostgreSQL, собранный в WebAssembly).
// Данные лежат в папке server/data, схема совместима с обычным PostgreSQL.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
export const db = new PGlite(path.join(here, "data"));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS role (
  role_code      TEXT PRIMARY KEY,
  role_name      TEXT NOT NULL,
  can_edit_price BOOLEAN NOT NULL DEFAULT FALSE,
  can_approve    BOOLEAN NOT NULL DEFAULT FALSE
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
  ["analyst", "Аналитик", true, false],
  ["head", "Руководитель отдела продаж", true, true],
  ["manager", "Менеджер по продажам", false, false],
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

  const { rows: roleRows } = await db.query("SELECT COUNT(*)::int AS count FROM role");
  if (roleRows[0].count === 0) {
    for (const role of ROLES) {
      await db.query(
        "INSERT INTO role (role_code, role_name, can_edit_price, can_approve) VALUES ($1, $2, $3, $4)",
        role,
      );
    }
  }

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
