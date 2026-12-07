// Разграничение доступа по роли пользователя.
// Аналитик: прогноз, история продаж, справочник рейсов, корректировка цены.
// Руководитель: всё как у аналитика + утверждение цены.
// Менеджер: только просмотр.
const PERMISSIONS = {
  analyst: { editPrice: true, approve: false, manageFlights: true, editSales: true },
  head: { editPrice: true, approve: true, manageFlights: false, editSales: true },
  manager: { editPrice: false, approve: false, manageFlights: false, editSales: false },
};

const ROLE_LABELS = {
  analyst: { name: "Аналитик", post: "Отдел продаж" },
  head: { name: "Сидоров И.П.", post: "Руководитель отдела продаж" },
  manager: { name: "Менеджер", post: "Менеджер по продажам" },
};

let currentRole = "analyst";

export function getCurrentRole() {
  return currentRole;
}

// Есть ли у текущей роли право: editPrice | approve | manageFlights | editSales
export function can(action) {
  const permissions = PERMISSIONS[currentRole] || PERMISSIONS.analyst;
  return Boolean(permissions[action]);
}

function applyRole() {
  const manualPrice = document.getElementById("manual-price");
  const savePrice = document.getElementById("save-price");
  const approvePrice = document.getElementById("approve-price");
  const saveSeries = document.getElementById("save-series");

  if (manualPrice) manualPrice.disabled = !can("editPrice");
  if (savePrice) savePrice.disabled = !can("editPrice");
  if (saveSeries) saveSeries.disabled = !can("editSales");

  if (approvePrice) approvePrice.classList.toggle("hidden", !can("approve"));

  document.querySelectorAll("[data-edit-only]").forEach((element) => {
    element.classList.toggle("hidden", !can("editSales"));
  });

  const label = ROLE_LABELS[currentRole] || ROLE_LABELS.analyst;
  const userName = document.getElementById("user-name");
  const userRole = document.getElementById("user-role");
  if (userName) userName.textContent = label.name;
  if (userRole) userRole.textContent = label.post;

  document.body.dataset.role = currentRole;
  document.dispatchEvent(new CustomEvent("role:changed"));
}

export function initAuth() {
  const select = document.getElementById("role-select");
  if (!select) return;

  currentRole = select.value || "analyst";
  applyRole();

  select.addEventListener("change", () => {
    currentRole = select.value;
    applyRole();
  });
}
