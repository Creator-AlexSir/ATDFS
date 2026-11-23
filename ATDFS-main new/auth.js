// Разграничение доступа по роли пользователя.
// Менеджер по продажам — только просмотр, без изменения цены.
const READONLY_ROLES = ["manager"];

const ROLE_LABELS = {
  analyst: { name: "Аналитик", post: "Отдел продаж" },
  head: { name: "Сидоров И.П.", post: "Руководитель отдела продаж" },
  manager: { name: "Менеджер", post: "Менеджер по продажам" },
};

let currentRole = "analyst";

export function getCurrentRole() {
  return currentRole;
}

function applyRole() {
  const readOnly = READONLY_ROLES.includes(currentRole);

  const manualPrice = document.getElementById("manual-price");
  const saveButton = document.getElementById("save-price");
  if (manualPrice) manualPrice.disabled = readOnly;
  if (saveButton) saveButton.disabled = readOnly;

  const label = ROLE_LABELS[currentRole] || ROLE_LABELS.analyst;
  const userName = document.getElementById("user-name");
  const userRole = document.getElementById("user-role");
  if (userName) userName.textContent = label.name;
  if (userRole) userRole.textContent = label.post;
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
