// Импорт рейсов из XLSX/CSV: разбор файла в браузере и запись через API.
import { createFlight } from "./api.js";

const HEADER_HINTS = {
  code: ["рейс", "код", "номер"],
  route: ["маршрут", "направление"],
  departure: ["дата", "вылет"],
  capacity: ["вместим", "мест", "кресел"],
};

// ------------------------------------------------------------------ CSV
function detectSeparator(text) {
  const firstLine = text.split(/\r?\n/)[0] || "";
  const semicolons = (firstLine.match(/;/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const tabs = (firstLine.match(/\t/g) || []).length;
  if (tabs >= semicolons && tabs >= commas && tabs > 0) return "\t";
  return semicolons >= commas ? ";" : ",";
}

function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, "");
  const separator = detectSeparator(clean);
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const char = clean[i];
    if (inQuotes) {
      if (char === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === separator) {
      row.push(field.trim());
      field = "";
    } else if (char === "\n") {
      row.push(field.trim());
      if (row.some((value) => value !== "")) rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }

  row.push(field.trim());
  if (row.some((value) => value !== "")) rows.push(row);
  return rows;
}

// ------------------------------------------------------------------ XLSX
function readUint32(view, offset) {
  return view.getUint32(offset, true);
}

function findEndOfCentralDirectory(bytes) {
  for (let i = bytes.length - 22; i >= 0 && i > bytes.length - 66000; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) {
      return i;
    }
  }
  return -1;
}

function parseZip(bytes) {
  const eocd = findEndOfCentralDirectory(bytes);
  if (eocd < 0) throw new Error("Файл не похож на XLSX (нет ZIP-структуры)");

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = readUint32(view, eocd + 10);
  let offset = readUint32(view, eocd + 16);
  const files = new Map();

  for (let n = 0; n < entries; n++) {
    if (readUint32(view, offset) !== 0x02014b50) break;

    const method = view.getUint16(offset + 10, true);
    const compressedSize = readUint32(view, offset + 20);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = readUint32(view, offset + 42);
    const name = new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLength));

    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = bytes.slice(dataStart, dataStart + compressedSize);

    files.set(name, { method, data });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

async function inflateText(entry) {
  const decoder = new TextDecoder("utf-8");
  if (entry.method === 0) return decoder.decode(entry.data);

  if (typeof DecompressionStream === "undefined") {
    throw new Error("Браузер не поддерживает распаковку XLSX — используйте CSV");
  }

  const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

function columnIndex(ref) {
  const letters = String(ref).replace(/\d+/g, "");
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return [...doc.getElementsByTagName("si")].map((si) =>
    [...si.getElementsByTagName("t")].map((t) => t.textContent).join(""),
  );
}

function parseSheet(xml, shared) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const rows = [];

  for (const rowEl of doc.getElementsByTagName("row")) {
    const row = [];
    for (const cell of rowEl.getElementsByTagName("c")) {
      const index = columnIndex(cell.getAttribute("r") || "A1");
      const type = cell.getAttribute("t");
      let value = "";

      if (type === "s") {
        const v = cell.getElementsByTagName("v")[0];
        value = v ? shared[Number(v.textContent)] ?? "" : "";
      } else if (type === "inlineStr") {
        value = [...cell.getElementsByTagName("t")].map((t) => t.textContent).join("");
      } else {
        const v = cell.getElementsByTagName("v")[0];
        value = v ? v.textContent : "";
      }

      row[index] = value;
    }
    if (row.some((value) => String(value).trim() !== "")) rows.push(row);
  }

  return rows;
}

async function parseXlsx(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const files = parseZip(bytes);

  const sheetEntry =
    files.get("xl/worksheets/sheet1.xml") ||
    [...files.entries()].find(([name]) => name.startsWith("xl/worksheets/sheet"))?.[1];
  if (!sheetEntry) throw new Error("В файле не найден лист XLSX");

  const sharedEntry = files.get("xl/sharedStrings.xml");
  const shared = sharedEntry ? parseSharedStrings(await inflateText(sharedEntry)) : [];
  return parseSheet(await inflateText(sheetEntry), shared);
}

// ------------------------------------------------------------------ общее
function excelSerialToDate(serial) {
  const ms = Math.round((Number(serial) - 25569) * 86400 * 1000);
  return new Date(ms);
}

function toDeparture(value) {
  if (value === undefined || value === null || value === "") return "";

  if (typeof value === "number" || /^\d{5}(\.\d+)?$/.test(String(value))) {
    const date = excelSerialToDate(Number(value));
    const pad = (n) => String(n).padStart(2, "0");
    return (
      `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
      `T${pad(date.getHours())}:${pad(date.getMinutes())}`
    );
  }

  return String(value).trim();
}

function isHeaderRow(row) {
  const text = row.map((cell) => String(cell).toLowerCase()).join(" ");
  return Object.values(HEADER_HINTS)
    .flat()
    .some((hint) => text.includes(hint));
}

function mapRow(row, headerMap) {
  if (headerMap) {
    return {
      code: row[headerMap.code],
      route: row[headerMap.route],
      departure: toDeparture(row[headerMap.departure]),
      capacity: row[headerMap.capacity],
    };
  }

  return {
    code: row[0],
    route: row[1],
    departure: toDeparture(row[2]),
    capacity: row[3],
  };
}

function buildHeaderMap(row) {
  const map = {};
  row.forEach((cell, index) => {
    const text = String(cell).toLowerCase();
    for (const [field, hints] of Object.entries(HEADER_HINTS)) {
      if (map[field] === undefined && hints.some((hint) => text.includes(hint))) {
        map[field] = index;
      }
    }
  });
  return map;
}

export async function readTableFile(file) {
  const name = (file.name || "").toLowerCase();
  if (name.endsWith(".xlsx")) return parseXlsx(file);
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return parseCsv(await file.text());
  }
  throw new Error("Поддерживаются только файлы .xlsx, .csv или .txt");
}

// Импорт: строки -> вызовы API. Возвращает { added, skipped, errors }
export async function importFlights(file) {
  const rows = await readTableFile(file);
  if (rows.length === 0) return { added: 0, skipped: 0, errors: ["Файл пустой"] };

  const first = rows[0];
  const hasHeader = isHeaderRow(first);
  const headerMap = hasHeader ? buildHeaderMap(first) : null;
  const dataRows = hasHeader ? rows.slice(1) : rows;

  const result = { added: 0, skipped: 0, errors: [] };

  for (const row of dataRows) {
    const flight = mapRow(row, headerMap);
    if (!String(flight.code || "").trim()) {
      result.skipped += 1;
      continue;
    }

    try {
      await createFlight({
        code: flight.code,
        route: flight.route,
        departure: flight.departure,
        capacity: flight.capacity,
      });
      result.added += 1;
    } catch (error) {
      result.skipped += 1;
      if (result.errors.length < 5) {
        result.errors.push(`${flight.code}: ${error.message}`);
      }
    }
  }

  return result;
}

export function initFlightImport() {
  const input = document.getElementById("flight-import-file");
  const button = document.getElementById("flight-import");
  if (!input || !button) return;

  button.addEventListener("click", async () => {
    const file = input.files && input.files[0];
    if (!file) {
      alert("Выберите файл .xlsx или .csv");
      return;
    }

    button.disabled = true;
    try {
      const result = await importFlights(file);
      const details = result.errors.length ? `\n\nОшибки:\n${result.errors.join("\n")}` : "";
      alert(
        `Импорт завершён.\nДобавлено рейсов: ${result.added}\nПропущено строк: ${result.skipped}${details}`,
      );
      input.value = "";
      document.dispatchEvent(new CustomEvent("flights:changed"));
    } catch (error) {
      alert(`Не удалось прочитать файл: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  });
}
