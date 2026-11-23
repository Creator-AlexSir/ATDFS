import { Navigation } from "./ui.js";
import { initAuth } from "./auth.js";
import { initBackend } from "./api.js";
import { initFlights } from "./flights.js";
import { initAnalytics } from "./dashboard.js";
import { initJournal } from "./journal.js";
import { initReports } from "./reports.js";

document.addEventListener("DOMContentLoaded", async () => {
  Navigation();
  initAuth();

  try {
    await initBackend();
  } catch (error) {
    console.error(error);
    alert(
      "Не удалось подключиться к базе данных.\n" +
        "Запустите сервер: в папке server выполните npm start и откройте http://localhost:3000",
    );
    return;
  }

  initFlights();
  initAnalytics();
  initJournal();
  initReports();
});
