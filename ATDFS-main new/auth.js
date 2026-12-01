// Разграничение доступа по роли пользователя.
const PERMISSIONS = {
  analyst: { editPrice: true, approve: false, manageFlights: false, editSales: true },
  head: { editPrice: true, approve: true, manageFlights: false, editSales: true },
  manager: { editPrice: false, approve: false, manageFlights: false, editSales: false },
  admin: { editPrice: false, approve: false, manageFlights: true, editSales: false },
};

const ROLE_LABELS = {
  analyst: { name: "Аналитик", post: "Отдел продаж" },
  head: { name: "Сидоров И.П.", post: "Руководитель отдела продаж" },
  manager: { name: "Менеджер", post: "Менеджер по продажам" },
  admin: { name: "Администратор", post: "Администратор БД" },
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

  document.querySelectorAll("[data-admin-only]").forEach((element) => {
    element.classList.toggle("hidden", !can("manageFlights"));
  });

  const label = ROLE_LABELS[currentRole] || ROLE_LABELS.analyst;
  const userName = document.getElementById("user-name");
  const userRole = document.getElementById("user-role");
  if (userName) userName.textContent = label.name;
  if (userRole) userRole.textContent = label.post;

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
