import test from 'node:test';
import assert from 'node:assert/strict';
import { currentWeatherLocation, fetchCurrentWeather, isWeatherLocation, locateWeather, searchWeatherLocations, weatherCondition } from '../frontend/weather.js';

const location = { name: '上海', latitude: 31.23, longitude: 121.47 };
const response = (data, status = 200) => new Response(JSON.stringify(data), { status });

test('maps every supported WMO condition to a journal mood without inventing sunshine for unknown codes', () => {
  for (const [codes, name, glyph, feeling] of [
    [[0], '晴天', 'sun', 'sunny'], [[1, 2], '多云', 'clear', 'clear'], [[3], '阴天', 'cloud', 'cloudy'],
    [[45, 48], '雾', 'haze', 'hazy'], [[51, 53, 55], '毛毛雨', 'umbrella', 'rainy'],
    [[56, 57, 66, 67], '冻雨', 'umbrella', 'rainy'], [[61], '小雨', 'umbrella', 'rainy'],
    [[63], '中雨', 'umbrella', 'rainy'], [[65], '大雨', 'umbrella', 'rainy'], [[71], '小雪', 'snowflake', 'snowy'],
    [[73], '中雪', 'snowflake', 'snowy'], [[75], '大雪', 'snowflake', 'snowy'], [[77], '雪粒', 'snowflake', 'snowy'],
    [[80, 81, 82], '阵雨', 'umbrella', 'rainy'], [[85, 86], '阵雪', 'snowflake', 'snowy'],
    [[95, 97], '雷雨', 'bolt', 'stormy'], [[96, 99], '雷雨伴冰雹', 'bolt', 'stormy'],
  ]) for (const code of codes) assert.deepEqual(weatherCondition(code), { name, glyph, feeling });
  for (const code of [null, undefined, '0', -1, 100]) assert.throws(() => weatherCondition(code), /未知天气代码/);
});

test('fetches Celsius current conditions for the selected coordinates, including zero and negative temperatures', async t => {
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const temperature of [0, -12.4, 23.7]) {
    fetch.mock.mockImplementation(async url => {
      assert.equal(url.origin, 'https://api.open-meteo.com');
      assert.equal(url.searchParams.get('latitude'), '31.23');
      assert.equal(url.searchParams.get('longitude'), '121.47');
      assert.equal(url.searchParams.get('current'), 'temperature_2m,weather_code');
      assert.equal(url.searchParams.get('timezone'), 'auto');
      assert.equal(url.searchParams.get('temperature_unit'), 'celsius');
      return response({ timezone: 'Asia/Shanghai', current: { temperature_2m: temperature, weather_code: 61, time: 1796788800 } });
    });
    assert.deepEqual(await fetchCurrentWeather(location), {
      name: '小雨', glyph: 'umbrella', feeling: 'rainy', temperature, updatedAt: 1796788800000, timezone: 'Asia/Shanghai',
    });
  }
});

test('rejects absent or null current conditions instead of displaying fake values', async t => {
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const current of [undefined, null, {}, { temperature_2m: null, weather_code: 0, time: 1 }, { temperature_2m: 5, weather_code: 0, time: null }]) {
    fetch.mock.mockImplementation(async () => response({ current }));
    await assert.rejects(fetchCurrentWeather(location), /暂未提供当前天气/);
  }
});

test('reports HTTP, API, network and timeout failures', async t => {
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const [implementation, message] of [
    [async () => response({}, 503), /暂时不可用/],
    [async () => response({ error: true }), /暂时不可用/],
    [async () => { throw new TypeError('Failed to fetch'); }, /检查网络/],
    [async () => { throw new DOMException('Aborted', 'AbortError'); }, /超时/],
  ]) {
    fetch.mock.mockImplementation(implementation);
    await assert.rejects(fetchCurrentWeather(location), message);
  }
});

test('searches Chinese cities and distinguishes same-named locations; empty results remain empty', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, 'https://geocoding-api.open-meteo.com');
    assert.equal(url.searchParams.get('name'), '上海');
    assert.equal(url.searchParams.get('language'), 'zh');
    return response({ results: [
      { ...location, admin1: '上海', country: '中国' },
      { ...location, latitude: 30, admin1: '其他省', country: '中国' },
    ] });
  });
  assert.deepEqual(await searchWeatherLocations(' 上海 '), [
    { ...location, label: '上海 · 中国' },
    { ...location, latitude: 30, label: '上海 · 其他省 · 中国' },
  ]);
  fetch.mock.mockImplementation(async () => response({}));
  assert.deepEqual(await searchWeatherLocations('不存在'), []);
  await assert.rejects(searchWeatherLocations(''), /至少两个字/);
  await assert.rejects(searchWeatherLocations('上'), /至少两个字/);
});

test('accepts valid saved coordinates including the equator and rejects corrupt locations', () => {
  assert.equal(isWeatherLocation(location), true);
  assert.equal(isWeatherLocation({ name: '赤道', latitude: 0, longitude: 0 }), true);
  for (const value of [null, {}, { ...location, name: '' }, { ...location, latitude: '31' }, { ...location, latitude: 91 }, { ...location, longitude: -181 }]) {
    assert.equal(isWeatherLocation(value), false);
  }
});

test('uses the actual device position to identify its city and reports denied or unavailable location', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, 'https://api.bigdatacloud.net');
    assert.equal(url.searchParams.get('latitude'), '0');
    assert.equal(url.searchParams.get('longitude'), '121.47');
    assert.equal(url.searchParams.get('localityLanguage'), 'zh');
    return response({ lookupSource: 'coordinates', city: '南昌市', locality: '青云谱区' });
  });
  assert.deepEqual(await locateWeather({ getCurrentPosition(success, failure, options) {
    assert.equal(options.timeout, 10000);
    success({ coords: { latitude: 0, longitude: 121.47 } });
  } }), { name: '南昌市', latitude: 0, longitude: 121.47 });
  await assert.rejects(locateWeather(null), /不支持定位，请搜索城市/);
  await assert.rejects(locateWeather({ getCurrentPosition(success, failure) { failure({ code: 1 }); } }), /权限未开启.*搜索城市/);
  await assert.rejects(locateWeather({ getCurrentPosition(success, failure) { failure({ code: 2 }); } }), /暂时无法获取位置/);
  await assert.rejects(locateWeather({ getCurrentPosition(success, failure) { failure({ code: 3 }); } }), /定位超时.*搜索城市/);
  await assert.rejects(locateWeather({ getCurrentPosition(success) { success({ coords: { latitude: NaN, longitude: 0 } }); } }), /无效位置/);
});

test('uses native device coordinates to identify a city without falling through to WebView permission denial', async t => {
  t.mock.method(globalThis, 'fetch', async () => response({ lookupSource: 'coordinates', city: '旧金山' }));
  for (const platform of ['ios', 'android', 'darwin']) {
    const geolocation = { getCurrentPosition() { throw new Error('WebView cannot provide location'); } };
    assert.deepEqual(await currentWeatherLocation({ platform, geolocation, nativeCurrentLocation: async () => ({ latitude: 0, longitude: -122.4 }) }), {
      name: '旧金山', latitude: 0, longitude: -122.4,
    });
    await assert.rejects(currentWeatherLocation({ platform, geolocation, nativeCurrentLocation: async () => ({ latitude: 91, longitude: 0 }) }), /无效位置/);
    await assert.rejects(currentWeatherLocation({ platform, geolocation, nativeCurrentLocation: async () => { throw new Error('定位权限未开启'); } }), /权限未开启/);
  }
  for (const platform of [undefined, 'linux', 'win32']) {
    assert.deepEqual(await currentWeatherLocation({ platform, geolocation: {
      getCurrentPosition(success) { success({ coords: { latitude: 37.7, longitude: -122.4 } }); },
    } }), { name: '旧金山', latitude: 37.7, longitude: -122.4 });
  }
});

test('uses a real locality when there is no city, without replacing the device coordinates with a city centre', async t => {
  t.mock.method(globalThis, 'fetch', async () => response({ lookupSource: 'coordinates', city: ' ', locality: ' 梅岭镇 ', latitude: 29, longitude: 116 }));
  assert.deepEqual(await currentWeatherLocation({ platform: 'ios', nativeCurrentLocation: async () => ({ latitude: 28.65, longitude: 115.90 }) }), {
    name: '梅岭镇', latitude: 28.65, longitude: 115.90,
  });
});

test('rejects missing city data and IP guesses rather than presenting them as a GPS city', async t => {
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const data of [
    { lookupSource: 'coordinates', city: '', locality: '' },
    { lookupSource: 'coordinates', principalSubdivision: '江西省' },
    { lookupSource: 'ip', city: '其他城市' },
  ]) {
    fetch.mock.mockImplementation(async () => response(data));
    await assert.rejects(currentWeatherLocation({ platform: 'darwin', nativeCurrentLocation: async () => location }), /未能识别当前位置的城市/);
  }
});

test('reports city lookup network, timeout and HTTP failures separately from weather failures', async t => {
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const [implementation, message] of [
    [async () => response({}, 503), /城市查询服务暂时不可用/],
    [async () => response({ error: true }), /城市查询服务暂时不可用/],
    [async () => { throw new TypeError('Failed to fetch'); }, /无法连接城市查询服务/],
    [async () => { throw new DOMException('Aborted', 'AbortError'); }, /城市查询请求超时/],
  ]) {
    fetch.mock.mockImplementation(implementation);
    await assert.rejects(currentWeatherLocation({ platform: 'ios', nativeCurrentLocation: async () => location }), message);
  }
});

test('keeps the resolved city and original GPS coordinates through the weather request', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.origin === 'https://api.bigdatacloud.net') return response({ lookupSource: 'coordinates', city: '南昌市' });
    assert.equal(url.origin, 'https://api.open-meteo.com');
    assert.equal(url.searchParams.get('latitude'), '28.65');
    assert.equal(url.searchParams.get('longitude'), '115.9');
    return response({ timezone: 'Asia/Shanghai', current: { temperature_2m: 7, weather_code: 3, time: 1796826600 } });
  });
  const place = await currentWeatherLocation({ platform: 'ios', nativeCurrentLocation: async () => ({ latitude: 28.65, longitude: 115.90 }) });
  const weather = await fetchCurrentWeather(place);
  assert.equal(`${place.name} · ${weather.name} ${Math.round(weather.temperature)}°C`, '南昌市 · 阴天 7°C');
  assert.equal(weather.feeling, 'cloudy');
});
