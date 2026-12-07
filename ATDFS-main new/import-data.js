// Чтение табличных файлов (XLSX/CSV) в браузере и извлечение ряда продаж.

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
export async function readTableFile(file) {
  const name = (file.name || "").toLowerCase();
  if (name.endsWith(".xlsx")) return parseXlsx(file);
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return parseCsv(await file.text());
  }
  throw new Error("Поддерживаются только файлы .xlsx, .csv или .txt");
}

function toNumber(value) {
  const text = String(value ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  if (text === "") return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function isHeaderRow(row) {
  const text = row.map((cell) => String(cell).toLowerCase()).join(" ");
  return ["период", "продано", "значение", "продажи", "шт"].some((hint) => text.includes(hint));
}

// Из таблицы достаём только ряд чисел продаж:
// 1) две колонки «период | значение» — берём вторую;
// 2) одна колонка/строка чисел — берём по порядку.
export function seriesFromRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const dataRows = isHeaderRow(rows[0]) ? rows.slice(1) : rows;
  const numbered = [];

  let sequential = true;
  for (let i = 0; i < dataRows.length; i++) {
    const row = dataRows[i];
    const numbers = row.map(toNumber).filter((value) => value !== null);

    if (numbers.length >= 2) {
      if (Math.round(numbers[0]) !== i + 1) sequential = false;
      numbered.push(numbers[numbers.length - 1]);
    } else if (numbers.length === 1) {
      numbered.push(numbers[0]);
      sequential = false;
    }
  }

  if (numbered.length === 0) return [];

  // Если первый столбец действительно нумерует периоды — уже взяли значения.
  // Если чисел в строке было много «в ряд», соберём их подряд.
  if (!sequential && dataRows.every((row) => row.map(toNumber).filter((v) => v !== null).length >= 2)) {
    const flat = [];
    for (const row of dataRows) {
      row.map(toNumber).forEach((value) => {
        if (value !== null) flat.push(value);
      });
    }
    return flat;
  }

  return numbered;
}

export async function importSeriesFromFile(file) {
  const rows = await readTableFile(file);
  const series = seriesFromRows(rows).filter((value) => value >= 0);
  if (series.length < 3) {
    throw new Error("в файле не найдено минимум 3 числовых значения ряда");
  }
  return series.map((value) => Math.round(value));
}
