-- Схема БД СПСА (PostgreSQL)
-- Используется сервером server/server.js через PGlite (PostgreSQL в WebAssembly).
-- Этот же файл подходит для обычного PostgreSQL: psql -f schema.sql

CREATE TABLE IF NOT EXISTS role (
  role_code          TEXT PRIMARY KEY,
  role_name          TEXT NOT NULL,
  can_edit_price     BOOLEAN NOT NULL DEFAULT FALSE,
  can_approve        BOOLEAN NOT NULL DEFAULT FALSE,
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

-- Начальные данные (заполняются сервером при первом запуске)
INSERT INTO role (role_code, role_name, can_edit_price, can_approve, can_manage_flights) VALUES
  ('analyst', 'Аналитик', TRUE, FALSE, FALSE),
  ('head', 'Руководитель отдела продаж', TRUE, TRUE, FALSE),
  ('manager', 'Менеджер по продажам', FALSE, FALSE, FALSE),
  ('admin', 'Администратор БД', FALSE, FALSE, TRUE)
ON CONFLICT (role_code) DO NOTHING;
