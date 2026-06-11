const cache = new Map();
const CACHE_TTL = 60_000; 

export async function getWeather(city) {
  if (!city?.trim()) throw new Error("Укажи город: /weather Almaty");

  const key = city.toLowerCase().trim();
  const cached = cache.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.result;

  const geoUrl = "https://nominatim.openstreetmap.org/search?" +
    new URLSearchParams({ q: city, format: "json", limit: "1" });
  const geoRes = await fetch(geoUrl, {
    headers: { "User-Agent": "EnglishPracticeBot/2.0 (educational)" },
  });
  const geoData = await geoRes.json();
  if (!geoData.length) throw new Error(`Город "${city}" не найден`);
  const { lat, lon, display_name } = geoData[0];

  const weatherUrl = "https://api.open-meteo.com/v1/forecast?" +
    new URLSearchParams({
      latitude: lat, longitude: lon,
      current: "temperature_2m,weather_code",
      timezone: "auto",
    });
  const weatherData = await (await fetch(weatherUrl)).json();
  const temp = weatherData.current.temperature_2m;
  const code = weatherData.current.weather_code;

  const EMOJI = { 0:"☀️", 1:"🌤", 2:"⛅️", 3:"☁️", 51:"🌦", 61:"🌧", 71:"❄️", 80:"🌦", 95:"⛈" };
  const emoji = EMOJI[code] ?? "🌡";
  const sign = temp >= 0 ? "+" : "";
  const result = `${emoji} *${display_name.split(",")[0]}:* ${sign}${Math.round(temp)}°C`;

  cache.set(key, { result, ts: Date.now() });
  return result;
}