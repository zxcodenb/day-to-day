export const WEATHER_MOODS = [
  { id: 'sunny', name: '晴天', meaning: '明朗、有劲', glyph: 'sun' },
  { id: 'clear', name: '多云', meaning: '平稳、心里有底', glyph: 'clear' },
  { id: 'cloudy', name: '阴天', meaning: '一般、还行', glyph: 'cloud' },
  { id: 'hazy', name: '雾天', meaning: '迷糊、有点累', glyph: 'haze' },
  { id: 'snowy', name: '雪天', meaning: '慢下来、不想动', glyph: 'snowflake' },
  { id: 'rainy', name: '雨天', meaning: '低落、难过', glyph: 'umbrella' },
  { id: 'stormy', name: '雷雨', meaning: '喘不过气', glyph: 'bolt' },
];

export function weatherInfo(id) { return WEATHER_MOODS.find(mood => mood.id === id); }

// WMO weather codes map to the journal's seven moods, while retaining the actual condition name.
const CONDITIONS = [
  [[0], '晴天', 'sunny'],
  [[1, 2], '多云', 'clear'],
  [[3], '阴天', 'cloudy'],
  [[45, 48], '雾', 'hazy'],
  [[51, 53, 55], '毛毛雨', 'rainy'],
  [[56, 57, 66, 67], '冻雨', 'rainy'],
  [[61], '小雨', 'rainy'],
  [[63], '中雨', 'rainy'],
  [[65], '大雨', 'rainy'],
  [[71], '小雪', 'snowy'],
  [[73], '中雪', 'snowy'],
  [[75], '大雪', 'snowy'],
  [[77], '雪粒', 'snowy'],
  [[80, 81, 82], '阵雨', 'rainy'],
  [[85, 86], '阵雪', 'snowy'],
  [[95, 97], '雷雨', 'stormy'],
  [[96, 99], '雷雨伴冰雹', 'stormy'],
];

export function weatherCondition(code) {
  const match = CONDITIONS.find(([codes]) => codes.includes(code));
  if (!match) throw new Error('天气服务返回了未知天气代码');
  const [, name, feeling] = match;
  return { name, glyph: weatherInfo(feeling).glyph, feeling };
}

export function isWeatherLocation(value) {
  return !!value && typeof value.name === 'string' && value.name.trim().length > 0
    && Number.isFinite(value.latitude) && Math.abs(value.latitude) <= 90
    && Number.isFinite(value.longitude) && Math.abs(value.longitude) <= 180;
}

async function requestJSON(url, service = '天气') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`${service}服务暂时不可用，请稍后重试`);
    const data = await response.json();
    if (data.error) throw new Error(`${service}服务暂时不可用，请稍后重试`);
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error(`${service}请求超时，请稍后重试`);
    if (error instanceof TypeError) throw new Error(`无法连接${service}服务，请检查网络`);
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchCurrentWeather(location) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: location.latitude, longitude: location.longitude,
    current: 'temperature_2m,weather_code', temperature_unit: 'celsius',
    timezone: 'auto', timeformat: 'unixtime', forecast_days: '1',
  });
  const data = await requestJSON(url);
  const current = data.current;
  if (!current || !Number.isFinite(current.temperature_2m) || !Number.isFinite(current.time)) {
    throw new Error('天气服务暂未提供当前天气，请稍后重试');
  }
  return {
    ...weatherCondition(current.weather_code), temperature: current.temperature_2m,
    updatedAt: current.time * 1000, timezone: data.timezone,
  };
}

export async function searchWeatherLocations(query) {
  const name = query.trim();
  if ([...name].length < 2) throw new Error('请输入至少两个字的城市名称');
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.search = new URLSearchParams({ name, count: '5', language: 'zh', format: 'json' });
  const data = await requestJSON(url);
  return (data.results || []).map(place => ({
    name: place.name, latitude: place.latitude, longitude: place.longitude,
    label: [...new Set([place.name, place.admin1, place.country].filter(Boolean))].join(' · '),
  }));
}

async function resolveWeatherCity(coordinates) {
  const place = { name: '当前位置', latitude: coordinates.latitude, longitude: coordinates.longitude };
  if (!isWeatherLocation(place)) throw new Error('定位服务返回了无效位置');
  const url = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client');
  url.search = new URLSearchParams({ latitude: place.latitude, longitude: place.longitude, localityLanguage: 'zh' });
  const data = await requestJSON(url, '城市查询');
  const name = data.city?.trim() || data.locality?.trim();
  if (data.lookupSource !== 'coordinates' || !name) throw new Error('未能识别当前位置的城市，请重试或搜索城市');
  place.name = name;
  return place;
}

export function locateWeather(geolocation = globalThis.navigator?.geolocation) {
  if (!geolocation) return Promise.reject(new Error('当前环境不支持定位，请搜索城市'));
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      position => resolve(position.coords),
      error => reject(new Error(error.code === 1
        ? '定位权限未开启，请在系统设置中允许定位，或搜索城市'
        : error.code === 3 ? '定位超时，请重试或搜索城市' : '暂时无法获取位置，请重试或搜索城市')),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 },
    );
  }).then(resolveWeatherCity);
}

export async function currentWeatherLocation({ platform, nativeCurrentLocation, geolocation } = {}) {
  if (['ios', 'android', 'darwin'].includes(platform) && nativeCurrentLocation) {
    return resolveWeatherCity(await nativeCurrentLocation());
  }
  return locateWeather(geolocation);
}
