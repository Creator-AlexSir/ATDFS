// Остановка сервера: npm run stop
const PORT = Number(process.env.PORT) || 3000;
const url = `http://localhost:${PORT}/api/shutdown`;

try {
  const response = await fetch(url, { method: "POST" });
  if (!response.ok) {
    console.error(`Сервер ответил ошибкой: ${response.status}`);
    process.exit(1);
  }
  console.log("Сервер остановлен, база данных закрыта.");
} catch (error) {
  console.log(`Сервер на порту ${PORT} не запущен (${error.message}).`);
}
