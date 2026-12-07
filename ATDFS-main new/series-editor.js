// Редактор истории продаж: просмотр и правка ряда по периодам.
// Используется и на вкладке «Аналитика», и на вкладке «Рейсы».
const PAGE_SIZE = 20;

export function createSeriesEditor(options = {}) {
  const state = {
    values: [],
    source: [],
    page: 0,
    readOnly: Boolean(options.readOnly),
    onChange: options.onChange || (() => {}),
    onSave: options.onSave || null,
    onImport: options.onImport || null,
  };

  const root = document.createElement("div");
  root.className = "series-editor";
  root.innerHTML = `
    <div class="series-summary">
      <span data-role="count">Периодов: 0</span>
      <span data-role="stats">—</span>
    </div>
    <div class="series-toolbar">
      <button type="button" class="just-button" data-act="add">+ Период</button>
      <button type="button" class="just-button" data-act="reset">Вернуть из БД</button>
      ${
        state.onImport
          ? '<button type="button" class="just-button" data-act="import"><i class="fa-solid fa-file-arrow-up"></i> Импорт данных из файла</button>' +
            '<input type="file" accept=".xlsx,.csv,.txt" class="visually-hidden" data-role="file">'
          : ""
      }
      <span class="series-toolbar-right">
        ${
          state.onSave
            ? '<button type="button" class="card-button" data-act="save"><i class="fa-solid fa-floppy-disk"></i> Сохранить ряд в БД</button>'
            : ""
        }
        <span class="series-pager">
          <button type="button" class="just-button" data-act="prev">◀</button>
          <span data-role="page">0 из 0</span>
          <button type="button" class="just-button" data-act="next">▶</button>
        </span>
      </span>
    </div>
    <div class="scroll series-table-wrap">
      <table class="series-table">
        <thead>
          <tr><th>Период</th><th>Продано, шт</th><th></th></tr>
        </thead>
        <tbody data-role="rows"></tbody>
      </table>
    </div>
  `;

  const countEl = root.querySelector('[data-role="count"]');
  const statsEl = root.querySelector('[data-role="stats"]');
  const pageEl = root.querySelector('[data-role="page"]');
  const rowsEl = root.querySelector('[data-role="rows"]');
  const addButton = root.querySelector('[data-act="add"]');
  const resetButton = root.querySelector('[data-act="reset"]');
  const prevButton = root.querySelector('[data-act="prev"]');
  const nextButton = root.querySelector('[data-act="next"]');
  const saveButton = root.querySelector('[data-act="save"]');
  const importButton = root.querySelector('[data-act="import"]');
  const fileInput = root.querySelector('[data-role="file"]');

  if (saveButton && state.onSave) {
    saveButton.addEventListener("click", () => state.onSave(getSeries()));
  }

  if (importButton && fileInput && state.onImport) {
    importButton.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      state.onImport(file);
      fileInput.value = "";
    });
  }

  function pageCount() {
    return Math.max(1, Math.ceil(state.values.length / PAGE_SIZE));
  }

  function summary() {
    const numbers = state.values.map(Number).filter((v) => Number.isFinite(v));
    countEl.textContent = `Периодов: ${state.values.length}`;
    if (numbers.length === 0) {
      statsEl.textContent = "нет данных";
      return;
    }
    const min = Math.min(...numbers);
    const max = Math.max(...numbers);
    const avg = numbers.reduce((s, v) => s + v, 0) / numbers.length;
    statsEl.textContent =
      `мин ${min} · макс ${max} · среднее ${avg.toFixed(1)}`;
  }

  function renderRows() {
    const start = state.page * PAGE_SIZE;
    const end = Math.min(start + PAGE_SIZE, state.values.length);

    const rows = [];
    for (let i = start; i < end; i++) {
      const value = state.values[i];
      rows.push(`
        <tr>
          <td class="num">${i + 1}</td>
          <td>
            <input type="number" class="form-input series-value" min="0" step="1"
                   data-index="${i}" value="${value}" ${state.readOnly ? "disabled" : ""}>
          </td>
          <td>
            ${
              state.readOnly
                ? ""
                : `<button type="button" class="just-button series-remove" data-index="${i}"
                     title="Удалить период">✕</button>`
            }
          </td>
        </tr>`);
    }

    if (rows.length === 0) {
      rows.push('<tr><td colspan="3" class="hint">Нет данных за этот рейс.</td></tr>');
    }

    rowsEl.innerHTML = rows.join("");
    pageEl.textContent = `${state.values.length ? start + 1 : 0}–${end} из ${state.values.length}`;
    prevButton.disabled = state.page <= 0;
    nextButton.disabled = state.page >= pageCount() - 1;
    addButton.disabled = state.readOnly;
    resetButton.disabled = state.readOnly;
    if (saveButton) saveButton.disabled = state.readOnly;
    if (importButton) importButton.disabled = state.readOnly;
    summary();
  }

  function commit() {
    state.onChange(getSeries(), { dirty: isDirty() });
  }

  function isDirty() {
    return state.values.join(",") !== state.source.join(",");
  }

  function getSeries() {
    return state.values.map((v) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
  }

  rowsEl.addEventListener("input", (event) => {
    const input = event.target.closest(".series-value");
    if (!input) return;
    const index = Number(input.dataset.index);
    state.values[index] = input.value === "" ? 0 : Number(input.value);
    summary();
    commit();
  });

  rowsEl.addEventListener("click", (event) => {
    const button = event.target.closest(".series-remove");
    if (!button) return;
    const index = Number(button.dataset.index);
    state.values.splice(index, 1);
    if (state.page >= pageCount()) state.page = pageCount() - 1;
    renderRows();
    commit();
  });

  addButton.addEventListener("click", () => {
    const last = state.values.length ? Number(state.values[state.values.length - 1]) : 0;
    state.values.push(Number.isFinite(last) ? last : 0);
    state.page = pageCount() - 1;
    renderRows();
    commit();
    const inputs = rowsEl.querySelectorAll(".series-value");
    inputs[inputs.length - 1]?.focus();
  });

  resetButton.addEventListener("click", () => {
    state.values = [...state.source];
    state.page = Math.min(state.page, pageCount() - 1);
    renderRows();
    commit();
  });

  prevButton.addEventListener("click", () => {
    if (state.page > 0) {
      state.page -= 1;
      renderRows();
    }
  });

  nextButton.addEventListener("click", () => {
    if (state.page < pageCount() - 1) {
      state.page += 1;
      renderRows();
    }
  });

  return {
    element: root,
    mount(container) {
      if (container) container.append(root);
    },
    setSeries(values, { silent = false } = {}) {
      state.values = Array.isArray(values) ? [...values] : [];
      state.source = Array.isArray(values) ? [...values] : [];
      state.page = 0;
      renderRows();
      if (!silent) commit();
    },
    getSeries,
    isDirty,
    setReadOnly(readOnly) {
      state.readOnly = Boolean(readOnly);
      renderRows();
    },
  };
}
