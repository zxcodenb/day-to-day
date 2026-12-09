import test from 'node:test';
import assert from 'node:assert/strict';
import { currentWeatherLocation, fetchCurrentWeather, isWeatherLocation, locateWeather, searchWeatherLocations, weatherCondition } from '../frontend/weather.js';

const location = { name: '上海', latitude: 31.23, longitude: 121.47 };
const response = (data, status = 200) => new Response(JSON.stringify(data), { status });

test('maps all supported WMO conditions without inventing sunshine for unknown codes', () => {
  for (const [codes, name, glyph] of [
    [[0], '晴天', 'sun'], [[1, 2], '多云', 'clear'], [[3], '阴天', 'cloud'],
    [[45, 48], '雾', 'haze'], [[51, 53, 55], '毛毛雨', 'umbrella'],
    [[56, 57, 66, 67], '冻雨', 'umbrella'], [[61], '小雨', 'umbrella'],
    [[63], '中雨', 'umbrella'], [[65], '大雨', 'umbrella'], [[71], '小雪', 'snowflake'],
    [[73], '中雪', 'snowflake'], [[75], '大雪', 'snowflake'], [[77], '雪粒', 'snowflake'],
    [[80, 81, 82], '阵雨', 'umbrella'], [[85, 86], '阵雪', 'snowflake'],
    [[95, 97], '雷雨', 'bolt'], [[96, 99], '雷雨伴冰雹', 'bolt'],
  ]) for (const code of codes) assert.deepEqual(weatherCondition(code), { name, glyph });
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
      name: '小雨', glyph: 'umbrella', temperature, updatedAt: 1796788800000, timezone: 'Asia/Shanghai',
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

test('uses the actual device position and offers city search when permission is denied or unavailable', async () => {
  assert.deepEqual(await locateWeather({ getCurrentPosition(success, failure, options) {
    assert.equal(options.timeout, 10000);
    success({ coords: { latitude: 0, longitude: 121.47 } });
  } }), { name: '当前位置', latitude: 0, longitude: 121.47 });
  await assert.rejects(locateWeather(null), /不支持定位，请搜索城市/);
  await assert.rejects(locateWeather({ getCurrentPosition(success, failure) { failure({ code: 1 }); } }), /权限未开启.*搜索城市/);
  await assert.rejects(locateWeather({ getCurrentPosition(success, failure) { failure({ code: 2 }); } }), /暂时无法获取位置/);
  await assert.rejects(locateWeather({ getCurrentPosition(success, failure) { failure({ code: 3 }); } }), /定位超时.*搜索城市/);
  await assert.rejects(locateWeather({ getCurrentPosition(success) { success({ coords: { latitude: NaN, longitude: 0 } }); } }), /无效位置/);
});

test('uses native device location on Apple and Android apps, without falling through to WebView permission denial', async () => {
  for (const platform of ['ios', 'android', 'darwin']) {
    const geolocation = { getCurrentPosition() { throw new Error('WebView cannot provide location'); } };
    assert.deepEqual(await currentWeatherLocation({ platform, geolocation, nativeCurrentLocation: async () => ({ latitude: 0, longitude: -122.4 }) }), {
      name: '当前位置', latitude: 0, longitude: -122.4,
    });
    await assert.rejects(currentWeatherLocation({ platform, geolocation, nativeCurrentLocation: async () => ({ latitude: 91, longitude: 0 }) }), /无效位置/);
    await assert.rejects(currentWeatherLocation({ platform, geolocation, nativeCurrentLocation: async () => { throw new Error('定位权限未开启'); } }), /权限未开启/);
  }
  for (const platform of [undefined, 'linux', 'win32']) {
    assert.deepEqual(await currentWeatherLocation({ platform, geolocation: {
      getCurrentPosition(success) { success({ coords: { latitude: 37.7, longitude: -122.4 } }); },
    } }), { name: '当前位置', latitude: 37.7, longitude: -122.4 });
  }
});
