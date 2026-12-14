import { WEATHER_MOODS, currentWeatherLocation, fetchCurrentWeather, isWeatherLocation, searchWeatherLocations, weatherInfo } from './weather.js';
import { css, palette, swatch, isDark } from './assets/color.js';
import { GLYPHS, STICKERS as ART_STICKERS } from './assets/art.js';
import { makeSky } from './assets/sky.js';
import { drawSkyPoster } from './sky-poster.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const STICKERS = [
  ['phone', '手机'], ['gift', '礼物'], ['shoe', '跑步'], ['tooth', '牙医'],
  ['book', '书'], ['coffee', '咖啡'], ['heart', '爱心'], ['home', '家'],
  ['bag', '包'], ['dumbbell', '运动'], ['bowl', '吃饭'], ['sparkle', '闪光'],
  ['music', '音乐'], ['plane', '飞机'], ['car', '开车'], ['leaf', '散步'],
  ['pill', '吃药'], ['pin', '地点'], ['person', '朋友'], ['laptop', '电脑'],
  ['camera', '拍照'], ['paw', '宠物'], ['laundry', '洗衣'], ['calendar', '日历'],
  ['send', '消息'], ['cake', '蛋糕'], ['water', '喝水'], ['money', '购物'],
];
const SUPPORTER_STICKERS = [
  ['mail', '信件'], ['bike', '骑车'], ['bus', '公交'], ['cart', '采购'], ['ball', '球'], ['scissors', '剪刀'],
  ['broom', '打扫'], ['parcel', '包裹'], ['tv', '电视'], ['game', '游戏'], ['key', '钥匙'], ['school', '学校'],
];
const el = (tag, attrs = {}, children = []) => {
  const node = ['svg', 'path', 'g'].includes(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.setAttribute('class', v);
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const child of [].concat(children)) if (child != null) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
};
const icon = (name, cls = 'gly', weight = 1) => {
  const glyph = GLYPHS[name];
  if (!glyph) return el('span', { class: cls, 'aria-hidden': 'true' });
  const body = glyph.filled
    ? `<path d="${glyph.d}" fill="currentColor" fill-rule="evenodd" stroke="currentColor" stroke-width="${.4 * glyph.thicken * weight}" stroke-linejoin="round" stroke-linecap="round"/>`
    : `<path d="${glyph.d}" fill="none" stroke="currentColor" stroke-width="${2 * weight}" stroke-linejoin="round" stroke-linecap="round"/>`;
  return el('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', html: body });
};
const sticker = (key, cls = 'stk') => {
  const aliases = { coffee: 'cup', bowl: 'fork', sparkles: 'sparkle' };
  const art = ART_STICKERS[aliases[key] || key] || ART_STICKERS.sparkle;
  return el('svg', { class: cls, viewBox: '0 0 24 24', style: `--tilt:${art.tilt}deg`, 'aria-hidden': 'true', html: `<g stroke-linecap="round" stroke-linejoin="round">${art.svg}</g>` });
};
const safeString = (value) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const initialParameters = new URLSearchParams(location.search);
const hasBridge = typeof window.mygo?.call === 'function';
const call = (method, ...args) => window.mygo.call(`Journal.${method}`, ...args);
const isIOS = () => window.mygo?.platform === 'ios' || nativeStatus?.ios === true;
const DEFAULT_SETTINGS = { textSize: 'standard', appearance: '', skyPalette: '', reducedMotion: false, notifications: false, dayStart: '04:00', eveningStart: '21:00', cloudSync: true, biometricLock: false };
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const SKY_STYLES = [['', '晴光'], ['lagoon', '浅海'], ['dusk', '晚霞']];
const EMPTY_ITEMS = [];
const EMPTY_DAY = { items: EMPTY_ITEMS, reflections: EMPTY_ITEMS };
const textWords = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh-CN', { granularity: 'word' }) : null;
let state, today, yesterday, localTime, evening, nativeStatus;
let demo = initialParameters.has('demo') || document.documentElement.dataset.demo === 'true';
let widgetMode = initialParameters.get('view') === 'widgets';
let viewDate, calendarMode = false, openModal = null, lastFocus = null, toastTimer;
let sky, skyPaint, gateVersion = 0, privacyEpoch = 0, snapshotVersion = 0;
let refreshing = false, suspended = false, authenticating = false, backdropPointer = null;
const WEATHER_LOCATION_KEY = 'daytoday-weather-location-v1';
let weatherLocation, liveWeather, weatherLoading = false, weatherError = '', weatherAttemptAt = 0, weatherRevision = 0;

// Browsers have their own journal; native snapshots are never written here.
const STORAGE_KEY = 'daytoday-web-journal-v1';
let browserDemo;
const journal = {
  async load(isDemo) {
    if (hasBridge) return call('Load', isDemo);
    if (isDemo) {
      browserDemo ||= await fetch('./assets/demo.json').then(response => {
        if (!response.ok) throw new Error('示例日记暂时打不开');
        return response.json();
      });
      return browserSnapshot(browserDemo, true);
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    const local = saved ? JSON.parse(saved) : { version: 1, days: {}, settings: DEFAULT_SETTINGS };
    if (local.version !== 1 || !local.days || !local.settings) throw new Error('日记格式不正确，原始内容已保留');
    return browserSnapshot(local, false);
  },
  async change(method, isDemo, ...args) {
    if (hasBridge) {
      const generation = privacyEpoch;
      try {
        const result = await call(method, isDemo, ...args);
        return generation === privacyEpoch ? result : null;
      } catch (error) {
        if (generation === privacyEpoch) throw error;
        return null;
      }
    }
    const clock = browserClock(isDemo);
    const next = editBrowser(method, state, clock, args);
    if (isDemo) browserDemo = next;
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    return browserSnapshot(next, isDemo, clock);
  },
};
function browserClock(isDemo) { return isDemo ? new Date(2026, 11, 9, 14, 19) : new Date(); }
function browserSnapshot(data, isDemo, clock = browserClock(isDemo)) {
  const settings = { ...DEFAULT_SETTINGS, ...data.settings };
  const today = logicalDate(clock, settings.dayStart);
  return { version: data.version, days: data.days, settings, today, yesterday: prevDate(today), localTime: clockTime(clock), evening: isEvening(clock, settings), demo: isDemo };
}
function editBrowser(method, data, clock, [date, arg, ending]) {
  if (method === 'SaveSettings') {
    const settings = date;
    if (!['standard', 'large'].includes(settings.textSize)) throw new Error('字号设置不正确');
    if (!validTime(settings.dayStart) || !validTime(settings.eveningStart)) throw new Error('请选择有效的时间');
    return { ...data, settings };
  }
  const current = logicalDate(clock, data.settings.dayStart);
  const previous = prevDate(current);
  const stored = data.days[date];
  if (method === 'DeleteAll') return { ...data, days: {} };
  if (date > current) throw new Error('明天还没有开始');
  if (method === 'DeleteDay') {
    if (date === current) throw new Error('只能删除往日记录');
    if (!stored) throw new Error('这一天没有记录');
    const days = { ...data.days };
    delete days[date];
    return { ...data, days };
  }
  const textOK = (text, limit) => text && [...text].length <= limit;
  const now = localTimestamp(clock);
  if (method === 'AddReflection') {
    if (!stored || date >= previous || !textOK(arg.trim(), 2000)) throw new Error('请选择已封存的往日，写下 1 到 2000 字的回顾');
    const day = { ...stored, reflections: [...(stored.reflections || EMPTY_ITEMS), { id: crypto.randomUUID(), text: arg.trim(), createdAt: now }], updatedAt: now };
    return { ...data, days: { ...data.days, [date]: day } };
  }
  const correcting = date === previous;
  if (date !== current && (!correcting || !['SaveItem', 'ToggleItem', 'SaveNote'].includes(method))) throw new Error('这一天不能再修改');
  if (!stored?.feeling && method !== 'SetFeeling') throw new Error(correcting ? '这一天没有记录' : '先选今天的心情');
  const day = stored ? { ...stored, updatedAt: now } : { date, feeling: '', ending: '', note: '', items: [], reflections: [], createdAt: now, updatedAt: now };
  switch (method) {
    case 'SetFeeling':
      if (!weatherInfo(arg)) throw new Error('请选择一种天气');
      if (ending && !day.feeling) throw new Error('先选今天的心情');
      if (ending && !day.ending && !isEvening(clock, data.settings)) throw new Error('晚上再记录结束时的心情');
      day[ending ? 'ending' : 'feeling'] = arg;
      break;
    case 'SaveItem': {
      const text = arg.text.trim();
      if (!textOK(text, 120)) throw new Error('每件事需要 1 到 120 个字');
      if (correcting && !arg.id) throw new Error('昨天只能修正已有的文字');
      if (!correcting) {
        if (!['intention', 'remember'].includes(arg.kind)) throw new Error('事项类型不正确');
        if (arg.time && !validTime(arg.time)) throw new Error('时间格式不正确');
        if (arg.reminder && !arg.time) throw new Error('请先设置提醒时间');
      }
      const items = day.items || EMPTY_ITEMS;
      if (!arg.id) {
        if (items.length >= 50) throw new Error('今天已经写了 50 件事');
        day.items = [...items, { ...arg, text, id: crypto.randomUUID(), done: false, remindedAt: '' }];
      } else {
        const index = items.findIndex(item => item.id === arg.id);
        if (index === -1) throw new Error('找不到这件事');
        const before = items[index];
        const after = correcting ? { ...before, text } : { ...before, ...arg, text };
        if (before.time !== after.time || before.reminder !== after.reminder) after.remindedAt = '';
        day.items = items.slice();
        day.items[index] = after;
      }
      break;
    }
    case 'ToggleItem':
    case 'DeleteItem': {
      const items = day.items || EMPTY_ITEMS;
      const index = items.findIndex(item => item.id === arg);
      if (index === -1) throw new Error('找不到这件事');
      day.items = items.slice();
      if (method === 'DeleteItem') day.items.splice(index, 1);
      else day.items[index] = { ...items[index], done: !items[index].done };
      break;
    }
    case 'SaveNote':
      if (correcting && !day.note) throw new Error('昨天只能修正已有的随记');
      if ([...arg].length > 2000) throw new Error('最多 2000 个字');
      day.note = arg.trim();
      break;
    default: throw new Error('操作不可用');
  }
  return { ...data, days: { ...data.days, [date]: day } };
}
function clockTime(date) { return `${pad(date.getHours())}:${pad(date.getMinutes())}`; }
function validTime(time) { return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time); }
function logicalDate(date, start) {
  if (clockTime(date) >= start) return dateKey(date);
  const previous = new Date(date);
  previous.setDate(previous.getDate() - 1);
  return dateKey(previous);
}
function isEvening(date, { dayStart, eveningStart }) {
  const time = clockTime(date);
  if (eveningStart >= dayStart) return time >= eveningStart || time < dayStart;
  return time >= eveningStart && time < dayStart;
}
function dateKey(date) { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
function prevDate(key) { const d = parseDate(key); d.setDate(d.getDate() - 1); return dateKey(d); }
function parseDate(key) { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); }
function pad(value) { return String(value).padStart(2, '0'); }
function localTimestamp(date) {
  const offset = -date.getTimezoneOffset();
  const abs = Math.abs(offset);
  return `${dateKey(date)}T${clockTime(date)}:${pad(date.getSeconds())}${offset >= 0 ? '+' : '-'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
function formatTime(value) { if (!value) return ''; const [h, m] = value.split(':').map(Number); return `${h}:${pad(m)}`; }
function intentions(day) {
  let total = 0, done = 0;
  for (const item of day.items || EMPTY_ITEMS) if (item.kind === 'intention') { total++; if (item.done) done++; }
  return { total, done };
}
function pluralDone({ total, done }) { return `${total} 件中做完 ${done} 件`; }
function dateText(key, long = true) {
  const d = parseDate(key);
  const weekday = '日一二三四五六'[d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日${long ? ` 星期${weekday}` : ''}`;
}
function suggestedFeeling(date) { return !demo && date === today ? liveWeather?.feeling : undefined; }
function horizontalSky(leading, trailing, style = state.settings.skyPalette) {
  const left = palette(leading, style), right = trailing === leading ? left : palette(trailing, style);
  return `linear-gradient(90deg, ${css(left.leftDeep)}, ${css(left.glow)} 42%, ${css(right.rightDeep)})`;
}
function ensureSky(feeling, ending, reach = .28) {
  const mood = weatherInfo(feeling) ? feeling : 'sunny';
  const trailing = weatherInfo(ending) ? ending : mood;
  const time = localTime ? Number(localTime.slice(0, 2)) + Number(localTime.slice(3)) / 60 : undefined;
  const reduced = document.body.classList.contains('reduced-motion');
  const style = state.settings.skyPalette;
  if (sky === undefined) {
    sky = makeSky($('#sky'), { leading: mood, trailing, style, reach, hour: time, live: !reduced, grain: .014 });
    $('#sky').hidden = !sky;
    $('#sky-fallback').hidden = !!sky;
  } else if (sky) {
    sky.live = !reduced;
    sky.set({ leading: mood, trailing, style, reach, hour: time, instant: reduced });
  }
  if (!sky) {
    const paint = `${mood}/${trailing}/${style}`;
    const fallback = $('#sky-fallback');
    if (paint !== skyPaint) { fallback.style.setProperty('--sky-paint', horizontalSky(mood, trailing)); skyPaint = paint; }
    fallback.style.setProperty('--sky-top', `${(1 - reach) * 100}%`);
  }
}
function showToast(text) {
  if ($('#journal-content').hidden) return;
  const box = $('#toast'); box.textContent = text; box.classList.add('visible'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.classList.remove('visible'); box.textContent = ''; }, 2350);
}
function applySettings() {
  if (isIOS() && document.body.dataset.appearance !== state.settings.appearance) {
    document.body.dataset.appearance = state.settings.appearance;
    void call('SetAppearance', state.settings.appearance).catch(error => showToast(error.message));
  }
  const dark = state.settings.appearance ? state.settings.appearance === 'dark' : systemDark.matches;
  document.documentElement.classList.toggle('dark', dark);
  $('meta[name="theme-color"]').content = dark ? '#191815' : '#fbf7f0';
  document.body.classList.toggle('large-text', state.settings.textSize === 'large');
  document.body.classList.toggle('reduced-motion', !!state.settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches);
}
function renderTaskRow(item, date, { popped = false } = {}) {
  const todayItem = date === today, yesterdayItem = date === yesterday;
  const editable = todayItem || yesterdayItem;
  const toggle = item.done ? '标记未完成' : '标记完成';
  const button = el('span', {
    class: `task${item.done ? ' is-done' : ''}${popped ? ' is-popping' : ''}`,
    role: editable ? 'button' : null, tabindex: editable ? '0' : null,
    'aria-label': editable ? `${todayItem ? toggle : '修正'}：${item.text}` : null,
    'aria-pressed': todayItem ? String(!!item.done) : null,
  });
  if (popped) {
    const settle = () => button.classList.remove('is-popping');
    button.addEventListener('animationend', settle, { once: true });
    setTimeout(settle, 600);
  }
  const text = item.text;
  const firstLength = text.codePointAt(0) > 0xffff ? 2 : 1;
  const last = textWords?.segment(text).containing(text.length - 1);
  const naturalEnd = last && /^\p{Script=Han}{2,4}$/u.test(last.segment) ? last.index : -1;
  const head = naturalEnd === 0 ? text.length : firstLength;
  button.append(el('span', { class: 'task-head' }, [sticker(item.done ? 'check' : item.sticker || 'sparkle'), el('span', { class: 'item-text', text: text.slice(0, head) })]));
  if (head < text.length) {
    const end = naturalEnd > 0 ? naturalEnd : text.length;
    if (end > head) button.append(el('span', { class: 'item-text', text: text.slice(head, end) }));
    if (end < text.length) button.append(el('span', { class: 'item-text task-end', text: text.slice(end) }));
  }
  if (item.time) button.append('\u2060', el('span', { class: 'item-time', text: '\u00a0' + formatTime(item.time) }));
  if (item.reminder && item.time && (hasBridge || demo)) button.append('\u2060', icon('bell', 'gly reminder-glyph'));
  if (!editable) return button;
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click(); }
    else if (event.key === 'F2') { event.preventDefault(); openItemSheet(date, item); }
  });
  if (yesterdayItem) {
    button.addEventListener('click', () => openItemSheet(date, item));
    return button;
  }
  let held = false, pressTimer;
  button.addEventListener('click', async () => {
    if (held || button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    try {
      if (accept(await journal.change('ToggleItem', demo, date, item.id))) renderMain(item.id);
    } catch (error) { showToast(error.message); }
    finally { button.removeAttribute('aria-busy'); }
  });
  button.addEventListener('contextmenu', event => { event.preventDefault(); if (!held) { held = true; openItemSheet(date, item); } });
  button.addEventListener('pointerdown', event => {
    held = false;
    if (event.isPrimary && event.button === 0) pressTimer = setTimeout(() => { held = true; openItemSheet(date, item); }, 520);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(type, () => clearTimeout(pressTimer));
  return button;
}
function addInline(kind, date) {
  const button = el('button', { class: 'inline-plus', type: 'button', 'aria-label': kind === 'remember' ? '添加别忘了' : '添加想做的事' }, icon('plus'));
  bindAddGesture(button, date, kind, () => openItemSheet(date, null, kind));
  return button;
}
function weatherSettingsValue() {
  if (!weatherLocation) return weatherError || '未设置';
  if (weatherLoading) return `${weatherLocation.name} · 更新中…`;
  if (liveWeather) return `${weatherLocation.name} · ${liveWeather.name} ${Math.round(liveWeather.temperature)}°C`;
  return `${weatherLocation.name} · ${weatherError || '天气暂不可用'}`;
}
function renderWeatherSettings(button) {
  $('.weather-setting-value', button).textContent = weatherSettingsValue();
}
function createWeatherSettingsAction() {
  const button = el('button', { type: 'button', class: 'settings-action weather-setting', 'data-weather-setting': true, onClick: openWeatherLocationSheet });
  button.append(el('span', { text: '天气' }), el('span', { class: 'weather-setting-value' }));
  renderWeatherSettings(button);
  return button;
}
function weatherDetailsValue() {
  if (!weatherLocation) return '尚未设置天气位置';
  if (weatherLoading) return '天气更新中…';
  if (liveWeather) return `${weatherLocation.name} · ${liveWeather.name} ${Math.round(liveWeather.temperature)}°C`;
  return weatherError || `${weatherLocation.name} · 天气暂不可用`;
}
function updateWeatherSettings() {
  $$('[data-weather-setting]').forEach(renderWeatherSettings);
  const details = $('#sheet [data-weather-details]');
  if (details) details.textContent = weatherDetailsValue();
}
function getCurrentWeatherLocation() {
  return currentWeatherLocation({
    platform: window.mygo?.platform,
    nativeCurrentLocation: () => window.mygo.call('Journal.CurrentWeatherLocation'),
  });
}
async function refreshLiveWeather(force = false) {
  if (!weatherLocation || demo || suspended || (!force && (document.hidden || weatherLoading || Date.now() - weatherAttemptAt < 15 * 60 * 1000))) return;
  const revision = ++weatherRevision;
  weatherAttemptAt = Date.now();
  weatherLoading = true; weatherError = '';
  updateWeatherSettings();
  let result, errorMessage = '';
  try { result = await fetchCurrentWeather(weatherLocation); }
  catch (error) { errorMessage = error.message; }
  if (revision !== weatherRevision) return;
  const previousFeeling = suggestedFeeling(today);
  liveWeather = result;
  weatherError = errorMessage;
  weatherLoading = false;
  updateWeatherSettings();
  if (state && viewDate === today && !calendarMode && !widgetMode && !state.days[today]?.feeling
      && previousFeeling !== suggestedFeeling(today)) renderMain();
}
function openWeatherLocationSheet() {
  openSheet({ title: '天气建议', className: 'form-sheet', render(sheet) {
    let operation = 0;
    const isActive = control => control.isConnected;
    sheet.append(el('p', { class: 'weather-details', 'data-weather-details': true, text: weatherDetailsValue() }));
    sheet.append(el('p', { class: 'section-detail', text: '设置位置后，可用当地天气作参考。每天的心情仍由你选择。' }));
    if (liveWeather && !weatherLoading) sheet.append(el('p', { class: 'date-label', text: `更新于 ${new Date(liveWeather.updatedAt).toLocaleString('zh-CN', { timeZone: liveWeather.timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` }));
    if (weatherLocation) sheet.append(el('button', { type: 'button', class: 'text-button', text: '刷新天气', disabled: weatherLoading, onClick: () => { closeSheet(); void refreshLiveWeather(true); } }));
    const status = el('p', { class: 'form-error', role: 'status' });
    const results = el('div', { class: 'menu-list weather-location-results' });
    const choose = async place => {
      try {
        try { localStorage.setItem(WEATHER_LOCATION_KEY, JSON.stringify(place)); } catch { /* In-memory selection still works when storage is unavailable. */ }
        weatherLocation = place;
        closeSheet();
        await refreshLiveWeather(true);
      } catch (error) { status.textContent = error.message; }
    };
    if (weatherLocation) sheet.append(el('button', { type: 'button', class: 'text-button weather-clear', text: '关闭天气建议', onClick: () => {
      try {
        localStorage.removeItem(WEATHER_LOCATION_KEY);
        ++weatherRevision;
        weatherLocation = liveWeather = undefined; weatherLoading = false; weatherError = '';
        closeSheet(); renderMain();
      } catch (error) { status.textContent = error.message; }
    } }));
    const locate = el('button', { type: 'button', class: 'secondary-button', text: '使用当前位置', onClick: async () => {
      const request = ++operation;
      locate.disabled = true; status.textContent = '正在定位…'; results.replaceChildren();
      try {
        const place = await getCurrentWeatherLocation();
        if (request === operation && isActive(locate)) await choose(place);
      } catch (error) { if (request === operation && isActive(locate)) status.textContent = error.message; }
      finally { locate.disabled = false; }
    } });
    const form = el('form', { class: 'weather-location-search' });
    const input = el('input', { type: 'search', placeholder: '搜索城市', 'aria-label': '搜索天气城市', autocomplete: 'off' });
    const search = el('button', { type: 'submit', class: 'secondary-button', text: '搜索' });
    input.addEventListener('input', () => { operation++; results.replaceChildren(); status.textContent = ''; });
    form.append(input, search);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const request = ++operation;
      search.disabled = true; status.textContent = '正在搜索…'; results.replaceChildren();
      try {
        const places = await searchWeatherLocations(input.value);
        if (request !== operation || !isActive(form)) return;
        status.textContent = places.length ? '' : '没有找到城市，请换个名称';
        for (const place of places) results.append(el('button', { type: 'button', text: place.label, onClick: () => choose(place) }));
      } catch (error) { if (request === operation && isActive(form)) status.textContent = error.message; }
      finally { search.disabled = false; }
    });
    const source = el('p', { class: 'settings-footer weather-source' }, [
      el('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer', text: 'Weather data by Open-Meteo' }),
      document.createTextNode(' · '),
      el('a', { href: 'https://www.geonames.org/', target: '_blank', rel: 'noopener noreferrer', text: 'GeoNames' }),
      document.createTextNode(' · '),
      el('a', { href: 'https://www.bigdatacloud.com/', target: '_blank', rel: 'noopener noreferrer', text: 'BigDataCloud' }),
    ]);
    sheet.append(locate, form, status, results, source);
  }});
}
function renderMoodSentence(date, feeling) {
  const sentence = el('p', { class: 'sentence' });
  const info = weatherInfo(feeling);
  if (!info) {
    sentence.append(el('span', { class: 'lead', text: '今天的心情' }), document.createTextNode(' '));
    sentence.append(el('button', { class: 'weather-inline', type: 'button', 'aria-label': '选择今天的心情', onClick: () => openWeatherSheet(date, false) }, [icon('sun'), '怎么样？']));
    return sentence;
  }
  const isToday = date === today;
  const mood = el(isToday ? 'button' : 'span', { class: 'weather-inline', type: isToday ? 'button' : null, 'aria-label': isToday ? `${info.name}，点击更改` : null }, [icon(info.glyph), info.name]);
  if (isToday) mood.addEventListener('click', () => openWeatherSheet(date, false));
  sentence.append(el('span', { class: 'lead', text: isToday ? '今天是' : '那天是' }),
    el('span', { class: 'weather-inline' }, [mood, el('span', { class: 'punct', text: '。' })]));
  return sentence;
}
function appendPhrase(sentence, items, label, renderItem, add = null) {
  sentence.append(' ', el('span', { class: 'lead phrase-label', text: label }));
  for (let i = 0; i < items.length; i++) {
    if (i) sentence.append(el('span', { class: 'punct separator', text: '、' }));
    sentence.append(renderItem(items[i]));
  }
  const stop = el('span', { class: 'punct', text: '。' });
  if (add) sentence.append('\u2060', el('span', { class: 'phrase-tail' }, [add, stop]));
  else sentence.append(stop);
}
function renderSentence(date, day, poppedId) {
  const sentence = renderMoodSentence(date, day.feeling);
  const items = day.items || EMPTY_ITEMS;
  for (const [kind, label] of [['intention', date === today ? '打算：' : '原本打算：'], ['remember', '别忘了：']]) {
    const list = items.filter(item => item.kind === kind);
    if (list.length || date === today) appendPhrase(sentence, list, label,
      item => renderTaskRow(item, date, { popped: item.id === poppedId }), date === today ? addInline(kind, date) : null);
  }
  return sentence;
}
function renderEnding(day, date) {
  const info = weatherInfo(day.ending);
  if (!info) {
    if (date !== today || !evening || !day.feeling) return null;
    return el('button', { class: 'text-button evening-button', type: 'button', onClick: () => openWeatherSheet(date, true) }, [icon('moon'), '晚上写一句']);
  }
  const editable = date === today;
  return el(editable ? 'button' : 'p', {
    class: 'ending-line', type: editable ? 'button' : null,
    onClick: editable ? () => openWeatherSheet(date, true) : null,
  }, [el('span', { text: '一天结束时' }), icon(info.glyph), el('span', { text: `${info.name}。` })]);
}
function renderReflections(day) {
  if (!day.reflections?.length) return null;
  const box = el('section', { class: 'reflections', 'aria-label': '往日回顾' });
  for (const note of day.reflections) {
    const item = el('article', { class: 'reflection' });
    const date = note.createdAt.slice(0, 10);
    item.append(el('div', { class: 'reflection-date', text: `${date.slice(0, 4)}年${dateText(date, false)}` }));
    item.append(el('p', { class: 'reflection-text', text: safeString(note.text) }));
    box.append(item);
  }
  return box;
}
function makeButton(label, glyph, fn, cls = 'fab') {
  const b = el('button', { type: 'button', class: cls, 'aria-label': label, onClick: fn });
  b.append(icon(glyph));
  if (cls !== 'fab add-fab') b.append(label);
  return b;
}
function openToday() {
  if (!state || $('#journal-content').hidden) return;
  widgetMode = calendarMode = false; viewDate = today;
  renderMain(); window.scrollTo(0, 0);
}
function renderMain(poppedId) {
  if (!state || $('#journal-content').hidden) return;
  const main = $('#main'), actions = $('#bottom-actions');
  if (isIOS()) widgetMode = false;
  main.classList.toggle('calendar-view', calendarMode);
  main.classList.toggle('widgets-view', widgetMode);
  document.body.classList.toggle('showing-calendar', calendarMode);
  actions.replaceChildren();
  if (widgetMode) { renderWidgets(main); return; }
  if (calendarMode) { renderCalendar(main); return; }
  const date = viewDate || today;
  const isToday = date === today;
  const day = state.days[date] || EMPTY_DAY;
  const progress = intentions(day);
  const suggested = suggestedFeeling(date);
  ensureSky(day.feeling || suggested, day.ending, .28 + (progress.total ? progress.done / progress.total * .12 : 0));
  main.replaceChildren(el('p', { class: 'date-label', text: dateText(date) }));
  if (day.feeling) {
    main.append(renderSentence(date, day, poppedId));
    if (day.createdAt) main.append(el('p', { class: 'journal-meta', text: `写于 ${formatTime(day.createdAt.slice(11, 16))} · ${pluralDone(progress)}` }));
  } else if (isToday) {
    const empty = el('section', { class: 'empty-sentence' }, renderMoodSentence(date));
    if (suggested) empty.append(el('p', { class: 'weather-suggestion', text: `当地天气：${weatherInfo(suggested).name} · 仅供参考` }));
    main.append(empty);
  } else main.append(el('p', { class: 'no-record', text: '这一天，留白。' }));
  const ending = renderEnding(day, date);
  if (ending) main.append(ending);
  if (day.note) {
    const editable = isToday || date === yesterday;
    main.append(el(editable ? 'button' : 'p', { class: 'day-note', type: editable ? 'button' : null,
      'aria-label': editable ? `编辑随记：${day.note}` : null, onClick: editable ? () => openNoteSheet(date) : null, text: day.note }));
  }
  const reflections = renderReflections(day);
  if (reflections) main.append(reflections);
  if (isToday) {
    const fab = makeButton('添加', 'plus', day.feeling ? null : () => openWeatherSheet(date, false), 'fab add-fab');
    if (day.feeling) bindAddGesture(fab, date, 'intention', () => openKindSheet(date));
    actions.append(fab);
  } else {
    if (day.feeling) {
      const tools = el('div', { class: 'past-actions' });
      if (date < yesterday) tools.append(makeButton('写一条回顾', 'pen', () => openReflectionSheet(date), 'text-button'));
      tools.append(makeButton('删除这一天', 'bin', () => confirmDeletion(date), 'text-button danger-text'));
      main.append(tools);
    }
    actions.append(makeButton('今天', 'arrowDown', openToday));
  }
}
function fmtMonth(month) { return `${month.getFullYear()}-${pad(month.getMonth() + 1)}`; }
function monthName(month) { return `${month.getFullYear()}年 ${month.getMonth() + 1}月`; }
function renderCalendar(main) {
  ensureSky('sunny', '', .26);
  main.replaceChildren();
  const moodsByMonth = new Map();
  let first = today;
  for (const [date, day] of Object.entries(state.days)) {
    if (date > today) continue;
    const mood = weatherInfo(day.feeling)?.name;
    if (!mood) continue;
    if (date < first) first = date;
    const month = date.slice(0, 7);
    const moods = moodsByMonth.get(month);
    if (moods) moods.push(mood);
    else moodsByMonth.set(month, [mood]);
  }
  const firstDate = parseDate(first);
  const cursor = new Date(firstDate.getFullYear(), firstDate.getMonth(), 1, 12);
  const end = parseDate(today);
  const months = [];
  while (cursor <= end) {
    months.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  if (!months.length) months.push(new Date(end.getFullYear(), end.getMonth(), 1));
  const weekdays = el('div', { class: 'weekdays', 'aria-hidden': 'true' });
  for (const name of ['日', '一', '二', '三', '四', '五', '六']) weekdays.append(el('span', { text: name }));
  main.append(weekdays);
  const monthsContainer = el('div', { class: 'months-container' });
  for (const month of months) {
    const section = el('section', { class: 'month', id: `month-${fmtMonth(month)}` });
    section.append(el('h2', { text: `${month.getMonth() + 1}月` }));
    const monthKey = fmtMonth(month);
    const currentMonth = monthKey === today.slice(0, 7);
    const moods = moodsByMonth.get(monthKey) || EMPTY_ITEMS;
    const count = moods.length;
    const summary = currentMonth ? `目前写了 ${count} 天` : count ? `写了 ${count} 天 · 大多是${mostFrequent(moods)}` : '还没有记录';
    section.append(el('p', { class: 'month-summary', text: summary }));
    const grid = el('div', { class: 'month-grid', role: 'grid', 'aria-label': monthName(month) });
    const offset = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
    for (let i = 0; i < offset; i++) grid.append(el('span', { 'aria-hidden': 'true' }));
    const maxDay = currentMonth ? end.getDate() : new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let n = 1; n <= maxDay; n++) {
      const key = `${monthKey}-${pad(n)}`;
      const day = state.days[key];
      const isToday = key === today;
      const button = el('button', { type: 'button', class: `calendar-day${day?.feeling ? '' : ' empty'}${isToday ? ' today' : ''}${day?.feeling && isDark(day.feeling) ? ' dark' : ''}`, text: String(n), 'aria-label': `${dateText(key)}${day?.feeling ? `，${weatherInfo(day.feeling)?.name}` : '，没有记录'}`, 'aria-current': isToday ? 'date' : null });
      if (day?.feeling && weatherInfo(day.feeling)) button.style.background = swatch(day.feeling, day.ending, state.settings.skyPalette);
      button.addEventListener('click', () => { viewDate = key; calendarMode = false; renderMain(); $('#main').scrollTop = 0; window.scrollTo({ top: 0, behavior: 'smooth' }); });
      grid.append(button);
    }
    section.append(grid);
    monthsContainer.append(section);
  }
  main.append(monthsContainer);
  const todayButton = el('button', { type: 'button', class: 'fab calendar-return', onClick: openToday }, ['今天', icon('arrowDown')]);
  $('#bottom-actions').append(todayButton);
}
function mostFrequent(items) {
  const counts = new Map();
  for (const item of items) counts.set(item, (counts.get(item) || 0) + 1);
  let result, max = 0;
  for (const [item, count] of counts) if (count > max) { result = item; max = count; }
  return result;
}
function accept(result, { reset = false } = {}) {
  if (!result || suspended || nativeStatus?.locked) return false;
  const data = result.state || result;
  const previousToday = today;
  state = { version: data.version, days: data.days, settings: { ...DEFAULT_SETTINGS, ...data.settings } };
  ({ today, yesterday, localTime, evening } = result);
  demo = result.demo ?? demo;
  if (reset || !viewDate || viewDate === previousToday || viewDate > today) viewDate = today;
  snapshotVersion++;
  applySettings();
  return true;
}
function setJournalInert(inert) {
  $('#main').inert = $('#toolbar').inert = $('#bottom-actions').inert = inert;
}
function closeSheet({ restore = true } = {}) {
  if (!openModal) return;
  const { onClose } = openModal;
  openModal = null;
  backdropPointer = null;
  $('#overlay').hidden = true;
  $('#sheet').replaceChildren();
  document.body.classList.remove('modal-open');
  setJournalInert(false);
  if (restore && lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  onClose?.();
}
function openSheet({ title, className = '', render, onClose, focusInput = false }) {
  if (!state || $('#journal-content').hidden) return;
  const replacing = !!openModal;
  if (replacing) closeSheet({ restore: false });
  else lastFocus = document.activeElement;
  const overlay = $('#overlay'), sheet = $('#sheet');
  sheet.className = `sheet ${className}`.trim();
  sheet.replaceChildren(el('h2', { id: 'sheet-title', text: title }),
    el('button', { type: 'button', class: 'sheet-close', 'aria-label': '关闭', onClick: () => closeSheet() }, icon('xmark')));
  render(sheet);
  openModal = { onClose };
  overlay.hidden = false;
  sheet.scrollTop = 0;
  document.body.classList.add('modal-open');
  setJournalInert(true);
  const input = focusInput && $('textarea, input:not([type="time"])', sheet);
  (input || sheet).focus({ preventScroll: true });
  if (input) input.scrollIntoView({ block: 'nearest' });
}
function openWeatherSheet(date, ending) {
  if (date !== today) return;
  const day = state.days[date];
  if (ending && (!day?.feeling || (!day.ending && !evening))) return;
  const selected = ending ? day.ending : day?.feeling;
  const suggested = !ending && !selected ? suggestedFeeling(date) : undefined;
  openSheet({ title: ending ? '一天结束时，是什么天气？' : '今天的心情，是什么天气？', className: 'weather-sheet', render(sheet) {
    const grid = el('div', { class: `weather-grid${selected ? ' has-selection' : ''}`, role: 'radiogroup', 'aria-label': ending ? '选择结束时的心情' : '选择今天的心情' });
    for (const weather of WEATHER_MOODS) {
      const option = el('button', { class: 'weather-option', type: 'button', role: 'radio', 'aria-checked': String(weather.id === selected) });
      const color = swatch(weather.id, undefined, state.settings.skyPalette);
      const sw = el('span', { class: 'weather-swatch', style: `background:${color}` });
      if (isDark(weather.id)) sw.style.color = '#fff';
      sw.append(icon(weather.glyph, 'gly', .78));
      const copy = el('span', { class: 'weather-copy' }, [el('span', { class: 'weather-word', text: weather.name }), el('span', { class: 'weather-meaning', text: weather.meaning })]);
      option.append(sw, copy);
      option.addEventListener('click', async () => {
        if (grid.getAttribute('aria-busy') === 'true') return;
        grid.setAttribute('aria-busy', 'true');
        try {
          if (!accept(await journal.change('SetFeeling', demo, date, weather.id, ending))) return;
          renderMain();
          if (!option.isConnected) return;
          if (ending && !selected) openNoteSheet(date, { closing: true });
          else closeSheet();
        } catch (error) { showToast(error.message); }
        finally { grid.removeAttribute('aria-busy'); }
      });
      grid.append(option);
    }
    sheet.append(grid);
    if (suggested) sheet.append(el('p', { class: 'section-detail weather-sheet-suggestion', text: `当地天气：${weatherInfo(suggested).name} · 仅供参考` }));
  }});
}
function openKindSheet(date) {
  openSheet({ title: '记下今天', className: 'form-sheet', render(sheet) {
    const menu = el('div', { class: 'menu-list' });
    menu.append(el('button', { type: 'button', onClick: () => openItemSheet(date) }, [sticker('sparkle'), '打算做的事', icon('plus')]),
      el('button', { type: 'button', onClick: () => openItemSheet(date, null, 'remember') }, [sticker('gift'), '别忘了的事', icon('plus')]),
      el('button', { type: 'button', onClick: () => openNoteSheet(date) }, [icon('pen'), '写一句今天']));
    if (evening || state.days[date]?.ending) menu.append(el('button', { type: 'button', onClick: () => openWeatherSheet(date, true) }, [icon('moon'), '一天结束的心情']));
    sheet.append(menu);
    if (nativeStatus?.speech) sheet.append(el('p', { class: 'section-detail', text: '也可以按住 + 说一件事。向上滑可继续录音。' }));
  }});
}
function openItemSheet(date, item = null, defaultKind = 'intention', { transcript = null, message = '' } = {}) {
  const correcting = date === yesterday && !!item;
  if (!correcting && (date !== today || !state.days[date]?.feeling)) return;
  let kind = item?.kind || defaultKind;
  let picked = item?.sticker || (kind === 'remember' ? 'gift' : 'sparkle');
  const notifications = hasBridge;
  openSheet({ title: transcript !== null ? '检查语音文字' : item ? '改一下' : '写下一件小事', className: 'form-sheet', focusInput: transcript === null && !message, render(sheet) {
    const placeholder = () => kind === 'remember' ? '别忘了什么？' : '今天想做什么？';
    const input = el('textarea', { class: 'item-input', rows: 2, placeholder: placeholder(), 'aria-label': '事项文字' });
    input.value = item?.text ?? transcript ?? '';
    const form = el('form');
    const error = el('p', { class: 'form-error', hidden: !message, role: 'alert', text: message });
    const fail = text => { error.hidden = false; error.textContent = text; };
    const inputRow = el('div', { class: 'item-editor' });
    const current = el('span', { class: 'sticker-current', 'aria-hidden': 'true' }, sticker(picked));
    inputRow.append(current, input);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit(); }
    });
    let timeInput, reminder, selectedSticker;
    const selectSticker = key => {
      picked = key;
      current.replaceChildren(sticker(key));
      if (selectedSticker) selectedSticker.classList.remove('selected');
      selectedSticker = $(`.sticker-picker [data-sticker="${key}"]`, form);
      selectedSticker?.classList.add('selected');
    };
    if (correcting) {
      form.append(inputRow, settingsSwitch('已完成', item.done, async () => {
        if (accept(await journal.change('ToggleItem', demo, date, item.id))) renderMain(item.id);
      }));
      sheet.append(el('p', { class: 'section-detail correction-detail', text: '昨天只能修正文字和完成状态。' }));
    } else {
      const segmented = el('div', { class: 'segmented', role: 'group', 'aria-label': '事项类型' });
      for (const [value, label] of [['intention', '打算做'], ['remember', '别忘了']]) {
        const control = el('button', { type: 'button', 'aria-pressed': String(kind === value), text: label });
        control.addEventListener('click', () => {
          if (kind === value) return;
          const defaultSticker = kind === 'remember' ? 'gift' : 'sparkle';
          kind = value;
          input.placeholder = placeholder();
          $('[aria-pressed="true"]', segmented).setAttribute('aria-pressed', 'false');
          control.setAttribute('aria-pressed', 'true');
          if (!item && picked === defaultSticker) selectSticker(kind === 'remember' ? 'gift' : 'sparkle');
        });
        segmented.append(control);
      }
      const picker = el('div', { class: 'sticker-picker', 'aria-label': '选一个贴纸' });
      const addSticker = ([key, label]) => {
        const control = el('button', { type: 'button', 'data-sticker': key, class: picked === key ? 'selected' : '', 'aria-label': label, title: label, onClick: () => selectSticker(key) }, sticker(key));
        if (picked === key) selectedSticker = control;
        picker.append(control);
      };
      STICKERS.forEach(addSticker);
      if (nativeStatus?.supporter?.owned) SUPPORTER_STICKERS.forEach(addSticker);
      timeInput = el('input', { type: 'time', 'aria-label': notifications ? '提醒时间' : '时间' });
      timeInput.value = item?.time || '';
      reminder = el('button', { class: 'field-row', type: 'button', role: 'switch', 'aria-checked': String(!!item?.reminder) }, [el('span', {}, [icon('bell'), '提前 15 分钟提醒']), el('span', { class: 'switch', 'aria-hidden': 'true' })]);
      reminder.addEventListener('click', () => { reminder.setAttribute('aria-checked', String(reminder.getAttribute('aria-checked') !== 'true')); });
      const clearTime = el('button', { class: 'time-clear', type: 'button', 'aria-label': '清除时间', onClick: () => { timeInput.value = ''; reminder.setAttribute('aria-checked', 'false'); } }, icon('xmark'));
      const timeRow = el('div', { class: 'field-row' }, [el('span', {}, [icon('clock'), notifications ? '提醒时间' : '时间']), el('span', { class: 'time-field' }, [timeInput, clearTime])]);
      form.append(segmented, inputRow, picker, timeRow);
      if (notifications) form.append(reminder);
    }
    const save = el('button', { class: 'primary-button', type: 'submit', text: item ? '保存' : '记下来' });
    const actions = el('div', { class: 'sheet-actions' });
    let remove;
    if (item && !correcting) {
      let armed = false;
      remove = makeButton('删除事项', 'bin', async () => {
        if (!armed) { armed = true; remove.lastChild.textContent = '确认删除'; remove.setAttribute('aria-label', '确认删除事项'); return; }
        remove.disabled = save.disabled = true;
        try {
          if (accept(await journal.change('DeleteItem', demo, date, item.id))) { if (form.isConnected) closeSheet(); renderMain(); }
        } catch (err) { fail(err.message); }
        finally { remove.disabled = save.disabled = false; }
      }, 'secondary-button danger-text');
      actions.append(remove);
    }
    actions.append(el('button', { class: 'secondary-button', type: 'button', text: '取消', onClick: () => closeSheet() }), save);
    form.append(error, actions);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      const text = safeString(input.value).trim();
      if (!text || [...text].length > 120) { fail('每件事需要 1 到 120 个字'); input.focus(); return; }
      if (correcting && text === item.text) { closeSheet(); return; }
      const payload = { id: item?.id || '', text };
      if (!correcting) {
        const time = timeInput.value;
        const enabled = reminder.getAttribute('aria-checked') === 'true';
        if (!time && enabled) { fail('请先设置提醒时间'); timeInput.focus(); return; }
        Object.assign(payload, { kind, sticker: picked, time, reminder: enabled });
      }
      save.disabled = true;
      if (remove) remove.disabled = true;
      try {
        if (accept(await journal.change('SaveItem', demo, date, payload))) {
          if (form.isConnected) closeSheet();
          renderMain(); showToast('记下来了');
        }
      } catch (err) { fail(err.message); }
      finally { save.disabled = false; if (remove) remove.disabled = false; }
    });
    sheet.append(form);
  }});
}

let dictation, pendingCancellation;
function bindAddGesture(button, date, kind, onTap) {
  button.classList.add('press-add');
  let held = false;
  button.addEventListener('contextmenu', event => event.preventDefault());
  button.addEventListener('click', event => {
    if (!held || event.detail === 0) onTap();
    held = false;
  });
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    held = false;
    const drag = new AbortController();
    const pointer = event.pointerId, x = event.clientX, y = event.clientY;
    let session;
    button.setPointerCapture(pointer);
    const timer = setTimeout(() => {
      if (!button.isConnected || openModal || suspended || date !== today) return;
      held = true;
      if (isIOS() && nativeStatus?.speech) session = startDictation(date, kind);
      else openItemSheet(date, null, kind);
      $('#overlay').setPointerCapture(pointer);
    }, 420);
    const options = { capture: true, signal: drag.signal };
    document.addEventListener('pointermove', move => {
      if (move.pointerId !== pointer) return;
      const up = y - move.clientY, sideways = Math.abs(move.clientX - x);
      if (!held && (Math.abs(up) > 14 || sideways > 14)) { clearTimeout(timer); held = true; }
      if (session && dictation === session && !session.locked && up > 45 && sideways < 60) {
        session.locked = true;
        session.hint.textContent = '录音已锁定。轻点「添加」结束，或取消。';
        session.finish.hidden = false;
      }
    }, options);
    const release = end => {
      if (end.pointerId !== pointer) return;
      drag.abort(); clearTimeout(timer);
      if (dictation !== session || !session || session.locked) return;
      if (end.type === 'pointercancel' || !session.ready) {
        openItemSheet(date, null, kind, { message: '录音已停止，可以改用文字输入。' });
      } else void finishDictation(session);
    };
    document.addEventListener('pointerup', release, options);
    document.addEventListener('pointercancel', release, options);
  });
}
function startDictation(date, kind) {
  const session = { date, kind, locked: false, ready: false, finishing: false, timer: 0 };
  dictation = session;
  openSheet({ title: '说一件事', className: 'form-sheet recording-sheet', onClose: () => cancelDictation(session), render(sheet) {
    session.transcript = el('p', { class: 'dictation-transcript', role: 'status', text: '正在打开麦克风…' });
    session.hint = el('p', { class: 'section-detail', text: '松开后检查文字，向上滑可继续录音。' });
    session.finish = el('button', { class: 'primary-button', type: 'button', text: '添加', hidden: true, onClick: () => finishDictation(session) });
    sheet.append(session.transcript, session.hint, el('div', { class: 'sheet-actions' }, [
      el('button', { class: 'secondary-button', type: 'button', text: '取消', onClick: () => closeSheet() }), session.finish,
    ]));
  }});
  session.start = (async () => {
    await pendingCancellation;
    if (dictation !== session) return;
    try {
      await call('StartDictation');
      if (dictation !== session) return;
      const status = await call('DictationStatus');
      if (dictation !== session) return;
      if (status.error) throw new Error(status.error);
      if (!status.recording) throw new Error('语音识别尚未开始');
      session.ready = true;
      session.transcript.textContent = status.text || '正在聆听…';
      if (!session.finishing) session.timer = setTimeout(() => pollDictation(session), 240);
    } catch (error) { if (dictation === session) openItemSheet(date, null, kind, { message: error.message }); }
  })();
  return session;
}
function cancelDictation(session) {
  if (dictation !== session) return;
  dictation = null;
  clearTimeout(session.timer);
  pendingCancellation = call('CancelDictation').catch(error => console.warn(error));
}
async function pollDictation(session) {
  try {
    const status = await call('DictationStatus');
    if (dictation !== session || session.finishing) return;
    if (status.error) throw new Error(status.error);
    const text = status.text || '正在聆听…';
    if (text !== session.transcript.textContent) session.transcript.textContent = text;
    if (status.recording) session.timer = setTimeout(() => pollDictation(session), 240);
    else void finishDictation(session);
  } catch (error) {
    if (dictation === session && !session.finishing) openItemSheet(session.date, null, session.kind, { message: error.message });
  }
}
async function finishDictation(session) {
  if (dictation !== session || session.finishing) return;
  session.finishing = true;
  clearTimeout(session.timer);
  session.finish.disabled = true;
  try {
    await session.start;
    if (dictation !== session) return;
    const text = safeString(await call('FinishDictation')).trim();
    if (dictation !== session) return;
    dictation = null;
    openItemSheet(session.date, null, session.kind, { transcript: text, message: text ? '' : '没有听到文字，可以直接输入。' });
  } catch (error) {
    if (dictation === session) openItemSheet(session.date, null, session.kind, { message: error.message });
  }
}
function openNoteSheet(date, { closing = false } = {}) {
  const day = state.days[date];
  if (!day?.feeling || (date !== today && (date !== yesterday || !day.note))) return;
  openTextSheet({ title: closing ? '给今天留一句话' : date === yesterday ? '修正随记' : '写一句今天',
    placeholder: '今天，过得怎么样？', value: day.note || '', optional: true, skip: closing,
    save: text => journal.change('SaveNote', demo, date, text) });
}
function openReflectionSheet(date) {
  if (date >= yesterday || !state.days[date]?.feeling) return;
  openTextSheet({ title: '写一条回顾', placeholder: '现在想起来……', save: text => journal.change('AddReflection', demo, date, text) });
}
function openTextSheet({ title, placeholder, value = '', optional = false, skip = false, save }) {
  openSheet({ title, className: 'form-sheet', focusInput: !skip, render(sheet) {
    const textarea = el('textarea', { class: 'note-input', placeholder, 'aria-label': title });
    textarea.value = value;
    const error = el('p', { class: 'form-error', hidden: true, role: 'alert' });
    const counter = el('p', { class: 'section-detail' });
    const count = () => { counter.textContent = `${[...textarea.value].length} / 2000`; };
    count(); textarea.addEventListener('input', count);
    const button = el('button', { class: 'primary-button', type: 'submit', text: '保存' });
    const form = el('form', {}, [textarea, counter, error, el('div', { class: 'sheet-actions' }, [
      el('button', { class: 'secondary-button', type: 'button', text: skip ? '先不写' : '取消', onClick: () => closeSheet() }), button,
    ])]);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (button.disabled) return;
      error.hidden = true;
      const text = safeString(textarea.value).trim();
      if ((!optional && !text) || [...text].length > 2000) {
        error.hidden = false; error.textContent = optional ? '最多 2000 个字' : '写下 1 到 2000 字的回顾'; return;
      }
      button.disabled = true;
      try {
        if (accept(await save(text))) { if (form.isConnected) closeSheet(); renderMain(); showToast('记下来了'); }
      } catch (err) { error.hidden = false; error.textContent = err.message; }
      finally { button.disabled = false; }
    });
    sheet.append(form);
  }});
}
async function exportJournal(format) {
  if (hasBridge) {
    try { const file = await call('Export', demo, format); if (file) showToast('日记已导出'); }
    catch (err) { showToast(err.message); }
    return;
  }
  const out = format === 'json' ? JSON.stringify(state, null, 2) : exportMarkdown(state);
  if (window.claude?.use) {
    try {
      const downloads = await window.claude.use('downloads');
      if (downloads) { await downloads.save({ filename: `day-to-day-${today}.${format}`, data: out }); showToast('日记已导出'); return; }
    } catch (error) { if (error.code !== 'declined') showToast(error.message); return; }
  }
  const blob = new Blob([out], { type: format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `day-to-day-${today}.${format}` }); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  showToast('日记已导出');
}
function exportMarkdown(data) {
  const lines = ['# Day to Day', ''];
  const literal = text => text.replace(/[\\*_`~\[\]<>]/g, '\\$&');
  for (const date of Object.keys(data.days).sort()) {
    const day = data.days[date]; if (!day.feeling) continue;
    let sentence = `今天是${weatherInfo(day.feeling).name}。`;
    for (const [kind, label] of [['intention', '打算'], ['remember', '别忘了']]) {
      const items = (day.items || EMPTY_ITEMS).filter(item => item.kind === kind);
      if (!items.length) continue;
      sentence += `${label}：${items.map(item => {
        const text = literal(item.text) + (item.time ? ` ${item.time}` : '');
        return item.done ? `~~${text}~~` : text;
      }).join('、')}。`;
    }
    if (day.ending) sentence += `一天结束时是${weatherInfo(day.ending).name}。`;
    lines.push(`## ${date}`, '', sentence, '');
    if (day.note) lines.push(day.note, '');
    for (const review of day.reflections || EMPTY_ITEMS) lines.push(`### 回顾 · ${review.createdAt.slice(0, 10)}`, '', review.text, '');
  }
  return lines.join('\n');
}
function switchJournalMode() {
  demo = !demo;
  const url = new URL(location.href);
  if (demo) url.searchParams.set('demo', '1'); else url.searchParams.delete('demo');
  url.searchParams.delete('view'); history.replaceState(null, '', url);
  calendarMode = widgetMode = false;
  concealJournal(); showGate({ message: '正在打开日记…' });
  void refresh({ reset: true });
  window.scrollTo(0, 0);
}
function settingsSection(title, contents) {
  const section = el('section', { class: 'settings-section' });
  section.append(el('h3', { class: 'section-title', text: title }), ...contents);
  return section;
}
function settingsAction(label, action, glyph = 'arrowRight') {
  return el('button', { type: 'button', class: 'settings-action', onClick: action }, [el('span', { text: label }), icon(glyph)]);
}
function openSettings() {
  openSheet({ title: '设置', className: 'form-sheet settings-sheet', render(sheet) {
    if (isIOS()) {
      const pack = settingsAction('支持包', openSupporterSheet, 'heart');
      pack.dataset.supporter = '';
      sheet.append(pack);
    }
    sheet.append(settingsSection('外观', [
      settingsChoice('明暗', 'appearance', [['', '跟随系统'], ['light', '浅色'], ['dark', '深色']]),
      settingsChoice('文字大小', 'textSize', [['standard', '标准'], ['large', '大字']]),
      settingsSwitch('减少动态效果', state.settings.reducedMotion, value => saveSettings({ reducedMotion: value })),
    ]),
      settingsSection('时间', [settingsTime('新的一天开始于', 'dayStart'), settingsTime('晚上开始于', 'eveningStart'),
        el('p', { class: 'section-detail', text: '晚上可记下结束时的心情。新的一天开始后，今天会移到「以前」。' })]));
    if (hasBridge && !demo) sheet.append(settingsSection('通知', [settingsSwitch('提醒通知', state.settings.notifications, async value => {
      if (value) await call('RequestNotificationPermission');
      await saveSettings({ notifications: value });
    }), el('p', { class: 'section-detail', text: '在设备上收到写日记的提示和你设置的事项提醒。' })]));
    if (!demo) sheet.append(settingsSection('天气', [createWeatherSettingsAction()]));
    if (isIOS() && !demo) {
      sheet.append(settingsSection('iCloud 同步', [settingsSwitch('同步写下的日子', state.settings.cloudSync, async value => {
        await saveSettings({ cloudSync: value }); await refresh({ reload: false });
      }), el('p', { class: 'section-detail', 'data-cloud-status': true, role: 'status', text: cloudStatusText() })]),
      settingsSection('隐私', [settingsSwitch('用面容 ID 锁定', state.settings.biometricLock, async value => {
        await saveSettings({ biometricLock: value }); await refresh({ reload: false });
      }), el('p', { class: 'section-detail', text: '解锁前隐藏日记。也可以使用触控 ID 或设备密码。' })]));
    }
    sheet.append(settingsSection('写下的日子', [settingsAction('导出或删除', openDataSheet)]));
    const examples = [settingsAction(demo ? '打开我的日记' : '查看截图示例', switchJournalMode)];
    if (!isIOS()) examples.push(settingsAction('小组件预览', () => { closeSheet({ restore: false }); widgetMode = true; calendarMode = false; renderMain(); window.scrollTo(0, 0); }, 'grid'));
    sheet.append(settingsSection('示例', examples));
    const help = [settingsLink('支持', 'https://daytoday.muhraufan.com/zh/support/'), settingsLink('隐私政策', 'https://daytoday.muhraufan.com/zh/privacy/')];
    sheet.append(settingsSection('关于 Day to Day', help), el('p', { class: 'settings-footer', 'data-app-version': true, text: `Day to Day · ${nativeStatus?.version || '0.1.0'}` }));
  }});
  if (isIOS()) void refresh({ reload: false });
}
function settingsLink(label, href) {
  return el('a', { class: 'settings-action', href, target: '_blank', rel: 'noopener noreferrer' }, [el('span', { text: label }), icon('arrowRight')]);
}
function settingsChoice(label, field, options) {
  const select = el('select', { 'aria-label': label });
  for (const [value, text] of options) select.append(el('option', { value, text }));
  select.value = state.settings[field];
  select.addEventListener('change', async () => {
    const previous = state.settings[field];
    select.disabled = true;
    try { await saveSettings({ [field]: select.value }); }
    catch (error) { select.value = previous; showToast(error.message); }
    finally { select.disabled = false; }
  });
  return el('label', { class: 'field-row' }, [el('span', { text: label }), select]);
}
function settingsTime(label, field) {
  const input = el('input', { type: 'time', required: true, 'aria-label': label });
  input.value = state.settings[field];
  input.addEventListener('change', async () => {
    const previous = state.settings[field];
    const value = input.value;
    if (!validTime(value)) { input.value = previous; return; }
    if (value === previous) return;
    input.disabled = true;
    try { await saveSettings({ [field]: value }); }
    catch (error) { input.value = previous; showToast(error.message); }
    finally { input.disabled = false; }
  });
  return el('label', { class: 'field-row setting-time' }, [el('span', { text: label }), input]);
}
function settingsSwitch(label, checked, fn) {
  const row = el('button', { class: 'field-row', type: 'button', role: 'switch', 'aria-checked': String(!!checked) });
  row.append(el('span', { text: label }), el('span', { class: 'switch', 'aria-hidden': 'true' }));
  row.addEventListener('click', async () => {
    const value = row.getAttribute('aria-checked') !== 'true';
    row.disabled = true;
    try { await fn(value); row.setAttribute('aria-checked', String(value)); }
    catch (error) { showToast(error.message); }
    finally { row.disabled = false; }
  });
  return row;
}
let settingsQueue = Promise.resolve();
function saveSettings(patch) {
  const mode = demo, generation = privacyEpoch;
  const request = settingsQueue.then(async () => {
    if (!state || suspended || privacyEpoch !== generation || demo !== mode) return;
    const result = await journal.change('SaveSettings', demo, { ...state.settings, ...patch });
    if (privacyEpoch === generation && demo === mode && accept(result)) renderMain();
  });
  settingsQueue = request.catch(() => {});
  return request;
}
function cloudStatusText() {
  if (!state?.settings.cloudSync) return '已关闭 · 日记留在本机。';
  return {
    ready: '已连接到 iCloud。', checking: '正在检查 iCloud…', disabled: 'iCloud 同步已关闭。',
    unavailable: 'iCloud 暂不可用 · 请检查 Apple 账户和 iCloud 设置。', error: '暂时无法同步 · 本机的日记仍会保存。',
  }[nativeStatus?.cloud] || '正在检查 iCloud…';
}
function refreshSettingsStatus() {
  const pack = $('[data-supporter] span');
  if (pack) pack.textContent = nativeStatus?.supporter?.owned ? '支持包 · 已拥有' : '支持包';
  const cloud = $('[data-cloud-status]');
  if (cloud) cloud.textContent = cloudStatusText();
  const version = $('[data-app-version]');
  if (version && nativeStatus?.version) version.textContent = `Day to Day · ${nativeStatus.version}`;
}
function openDataSheet() {
  openSheet({ title: '写下的日子', className: 'form-sheet', render(sheet) {
    sheet.append(el('p', { class: 'section-detail', text: 'Markdown 保留一天一句话的样子，JSON 包含所有记录。' }),
      el('div', { class: 'settings-list' }, [settingsAction('导出 Markdown', () => exportJournal('md'), 'document'),
        settingsAction('导出 JSON', () => exportJournal('json'), 'code'),
        el('button', { type: 'button', class: 'settings-action danger-text', onClick: () => confirmDeletion() }, [el('span', { text: '全部删除' }), icon('bin')])]));
  }});
}
function confirmDeletion(date) {
  const all = date === undefined;
  const subject = all ? '全部日记' : `${dateText(date, false)}的日记`;
  const cloud = isIOS() && !demo && state.settings.cloudSync;
  openSheet({ title: all ? '全部删除？' : '删除这一天？', className: 'form-sheet', render(sheet) {
    const remove = el('button', { type: 'button', class: 'primary-button destructive-button', text: all ? '确认全部删除' : '确认删除这一天' });
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        const result = all ? await journal.change('DeleteAll', demo) : await journal.change('DeleteDay', demo, date);
        if (!accept(result)) return;
        if (remove.isConnected) closeSheet({ restore: false });
        widgetMode = false; calendarMode = !all; viewDate = today;
        renderMain(); window.scrollTo(0, 0); showToast(all ? '所有日记已删除' : '这一天已删除');
      } catch (error) { showToast(error.message); }
      finally { remove.disabled = false; }
    });
    sheet.append(el('p', { class: 'section-detail', text: `${subject}将被永久删除。${cloud ? 'iCloud 中相应的记录也会删除。' : ''}想保留一份的话，请先导出。` }),
      el('div', { class: 'sheet-actions' }, [el('button', { type: 'button', class: 'secondary-button', text: '取消', onClick: all ? openDataSheet : () => closeSheet() }), remove]));
  }});
}
function openSupporterSheet() {
  if (!isIOS()) return;
  openSheet({ title: '支持包', className: 'form-sheet', render(sheet) {
    const status = el('p', { class: 'section-detail', role: 'status' });
    const buy = el('button', { type: 'button', class: 'primary-button', text: '购买支持包' });
    const restore = el('button', { type: 'button', class: 'secondary-button', text: '恢复购买' });
    const samples = el('div', { class: 'supporter-samples', 'aria-hidden': 'true' }, SUPPORTER_STICKERS.map(([key]) => sticker(key)));
    const controls = el('div');
    const draw = message => {
      const supporter = nativeStatus?.supporter;
      const owned = !!supporter?.owned;
      buy.hidden = restore.hidden = owned;
      buy.disabled = !supporter?.available;
      buy.textContent = supporter?.price ? `购买支持包 · ${supporter.price}` : '购买支持包';
      restore.disabled = false;
      status.textContent = message || (owned ? '已拥有支持包。' : supporter?.available ? '一次购买，无需订阅。' : 'App Store 目前未提供支持包。');
      controls.replaceChildren(settingsAction(owned ? '天空海报' : '预览天空海报', openPosterSheet, 'calendar'));
      const palettes = el('div', { class: 'sky-choices' });
      const icons = el('div', { class: 'sky-choices' });
      for (const [style, title] of SKY_STYLES) {
        const gradient = horizontalSky('sunny', 'sunny', style);
        const name = style ? style[0].toUpperCase() + style.slice(1) : '';
        const choice = (group, current, action, pic) => {
          const button = el('button', { type: 'button', 'aria-pressed': String(current), disabled: !!style && !owned }, [pic, title]);
          button.addEventListener('click', async () => {
            if (current) return;
            for (const control of group.children) control.disabled = true;
            try { await action(); if (status.isConnected) draw(); }
            catch (error) { if (status.isConnected) draw(error.message); }
          });
          group.append(button);
        };
        choice(palettes, state.settings.skyPalette === style, () => saveSettings({ skyPalette: style }), el('span', { style: `background:${gradient}` }));
        choice(icons, nativeStatus.appIcon === name, async () => {
          const appIcon = await call('SetAppIcon', name);
          if (nativeStatus) nativeStatus.appIcon = appIcon;
        }, el('span', { class: 'icon-sample', style: `background:linear-gradient(#fbf7f0 40%, transparent 45%),${gradient}` }, icon('sun')));
      }
      controls.append(settingsSection('天空配色', [palettes]), settingsSection('App 图标', [icons]));
    };
    const request = async method => {
      buy.disabled = restore.disabled = true;
      status.textContent = method === 'PurchaseSupporter' ? '正在打开 App Store…' : '正在检查购买记录…';
      try {
        const supporter = await call(method);
        if (!status.isConnected) return;
        nativeStatus.supporter = supporter;
        if (supporter.owned || method === 'SupporterStatus') draw();
        else draw(method === 'RestoreSupporter' ? '没有找到可恢复的支持包。' : '购买尚未完成。');
      } catch (error) { if (status.isConnected) draw(error.message); }
    };
    buy.addEventListener('click', () => request('PurchaseSupporter'));
    restore.addEventListener('click', () => request('RestoreSupporter'));
    sheet.append(el('p', { class: 'section-detail', text: '解锁天空海报、更多天空配色、贴纸和 App 图标。写日记和阅读过去的日子始终免费。' }),
      samples, controls, status, el('div', { class: 'sheet-actions' }, [restore, buy]));
    draw();
    void request('SupporterStatus');
  }});
}
function openPosterSheet() {
  const owned = !!nativeStatus?.supporter?.owned;
  openSheet({ title: owned ? '天空海报' : '天空海报预览', className: 'form-sheet', render(sheet) {
    const months = new Set(Object.keys(state.days).filter(date => date <= today && state.days[date].feeling).map(date => date.slice(0, 7)));
    if (!months.size) months.add(today.slice(0, 7));
    const select = el('select', { 'aria-label': '海报月份' });
    for (const month of [...months].sort().reverse()) select.append(el('option', { value: month, text: monthName(parseDate(`${month}-01`)) }));
    if (viewDate && months.has(viewDate.slice(0, 7))) select.value = viewDate.slice(0, 7);
    const canvas = el('canvas', { class: 'sky-poster', width: 840, height: 1120, role: 'img', 'aria-label': '每个日子的心情颜色' });
    const paletteBar = el('div', { class: 'segmented', role: 'group', 'aria-label': '海报配色' });
    let style = state.settings.skyPalette;
    const draw = () => {
      drawSkyPoster(canvas, select.value, state.days, today, style);
      for (const button of paletteBar.children) button.setAttribute('aria-pressed', String(button.value === style));
    };
    for (const [value, text] of SKY_STYLES) paletteBar.append(el('button', { type: 'button', value, text, onClick: () => { style = value; draw(); } }));
    select.addEventListener('change', draw);
    const save = el('button', { type: 'button', class: 'primary-button', text: '导出 PNG', hidden: !owned, onClick: async () => {
      save.disabled = true;
      try {
        const poster = el('canvas', { width: 2100, height: 2800 });
        drawSkyPoster(poster, select.value, state.days, today, style);
        const png = poster.toDataURL('image/png').split(',')[1];
        poster.width = poster.height = 0;
        if (await call('ExportSkyPoster', select.value, png)) showToast('海报已导出');
      } catch (error) { showToast(error.message); }
      finally { save.disabled = false; }
    } });
    sheet.append(el('label', { class: 'field-row' }, [demo ? '示例月份' : '月份', select]), canvas, paletteBar,
      el('p', { class: 'section-detail', text: '仅包含日期和天空颜色，保留没有写下的留白。' }),
      el('div', { class: 'sheet-actions' }, [el('button', { type: 'button', class: 'secondary-button', text: '返回支持包', onClick: openSupporterSheet }), save]));
    draw();
  }});
}
function hotkeys(event) {
  if (event.key === 'Escape' && openModal) { event.preventDefault(); closeSheet(); return; }
  if (openModal && event.key === 'Tab') {
    const controls = $$('#sheet :is(button, input, textarea, select, a[href]):not([disabled]):not([hidden])');
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === $('#sheet'))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    return;
  }
  if (!state || $('#journal-content').hidden || openModal || !(event.metaKey || event.ctrlKey) || event.altKey) return;
  if (event.key === '2') { event.preventDefault(); toggleCalendar(); }
  else if (event.key === ',') { event.preventDefault(); openSettings(); }
  else if (event.key.toLowerCase() === 'n') { event.preventDefault(); openToday(); if (state.days[today]?.feeling) openKindSheet(today); else openWeatherSheet(today, false); }
}

function concealJournal() {
  privacyEpoch++;
  $('#journal-content').hidden = true;
  closeSheet({ restore: false });
  $('#main').replaceChildren(); $('#bottom-actions').replaceChildren();
  const toast = $('#toast'); toast.classList.remove('visible'); toast.textContent = '';
  clearTimeout(toastTimer);
  lastFocus = null;
  state = undefined;
  sky?.hold(true);
}
function showGate({ title = 'Day to Day', message, label, action, locked = false }) {
  const gate = $('#privacy-gate');
  const heading = el('h1', { id: 'privacy-title', text: title });
  const status = el('p', { text: message, role: 'status' });
  const button = label && el('button', { type: 'button', class: 'primary-button', text: label, onClick: event => action(event.currentTarget, status) });
  gate.replaceChildren(el('div', { class: 'privacy-card' }, [locked ? icon('key') : null, heading, status, button || null]));
  gate.hidden = false;
}
function showLockedJournal() {
  concealJournal();
  showGate({ title: '日记已锁定', message: '解锁后查看你写下的日子。', label: '解锁日记', action: unlockJournal, locked: true });
}
async function unlockJournal(button, status) {
  if (authenticating || suspended) return;
  authenticating = true; button.disabled = true;
  status.textContent = '请在设备提示中解锁。';
  const generation = privacyEpoch;
  try {
    await call('Unlock');
    if (!suspended && generation === privacyEpoch) await refresh();
  } catch (error) {
    if (button.isConnected && !suspended) status.textContent = error.message;
  } finally { authenticating = false; button.disabled = false; }
}
async function refresh({ reset = false, reload = true } = {}) {
  if (suspended) return;
  const generation = ++gateVersion, revision = snapshotVersion;
  refreshing = true;
  try {
    if (hasBridge) {
      const status = await call('NativeStatus');
      if (suspended || generation !== gateVersion) return;
      nativeStatus = status;
      if (status.locked) {
        showLockedJournal();
        void call('NativeGateReady').catch(error => console.warn(error));
        return;
      }
      refreshSettingsStatus();
    }
    if (state && !reload) return;
    const result = await journal.load(demo);
    if (suspended || generation !== gateVersion || (revision !== snapshotVersion && state)) return;
    if (state && today !== result.today) closeSheet({ restore: false });
    if (!accept(result, { reset })) return;
    $('#privacy-gate').hidden = true;
    $('#journal-content').hidden = false;
    sky?.hold(document.hidden);
    renderMain();
    void refreshLiveWeather();
  } catch (error) {
    if (suspended || generation !== gateVersion) return;
    if (isIOS() || !state) {
      concealJournal();
      showGate({ message: error.message || '日记暂时打不开。', label: '再试一次', action: () => refresh() });
    } else showToast(error.message);
  } finally { if (generation === gateVersion) refreshing = false; }
}
function toggleCalendar() {
  if (!state || $('#journal-content').hidden) return;
  if (calendarMode) { openToday(); return; }
  widgetMode = false; calendarMode = true; renderMain(); window.scrollTo(0, 0);
}
function checkClock() {
  if (!state || document.hidden || suspended || refreshing) return;
  if (!demo) {
    const now = new Date();
    if (logicalDate(now, state.settings.dayStart) !== today || isEvening(now, state.settings) !== evening) { void refresh(); return; }
  }
  if (nativeStatus?.cloud === 'checking' && $('[data-cloud-status]')) void refresh({ reload: false });
  void refreshLiveWeather();
}
function suspendJournal() {
  if (suspended) return;
  suspended = true;
  ++gateVersion; refreshing = false;
  concealJournal();
  showGate({ message: '日记已隐藏。' });
}
function resumeJournal() {
  suspended = false;
  void refresh();
}
function initialize() {
  if (hasBridge) {
    document.body.classList.add(['ios', 'android'].includes(window.mygo.platform) ? 'mobile' : 'desktop');
    document.body.dataset.platform = window.mygo.platform || 'mygo';
  } else document.body.classList.add('browser');
  try {
    const saved = JSON.parse(localStorage.getItem(WEATHER_LOCATION_KEY));
    if (isWeatherLocation(saved)) weatherLocation = saved;
  } catch { /* The journal still opens if the independent weather preference was damaged. */ }
  systemDark.addEventListener('change', () => { if (state) applySettings(); });
  let pull;
  document.addEventListener('touchstart', event => {
    pull = event.touches.length === 1 && !openModal && !calendarMode && !widgetMode && viewDate === today && window.scrollY <= 0 && !event.target.closest('button, [role="button"], input, textarea, select') ? event.touches[0] : null;
  }, { passive: true });
  document.addEventListener('touchend', event => {
    if (!pull) return;
    const end = event.changedTouches[0];
    if (end.clientY - pull.clientY > 76 && Math.abs(end.clientX - pull.clientX) < 48 && !openModal && !calendarMode) toggleCalendar();
    pull = null;
  }, { passive: true });
  document.addEventListener('touchcancel', () => { pull = null; }, { passive: true });
  $('#calendar-toggle').append(icon('calendar'));
  $('#settings-toggle').append(icon('sliders'));
  $('#calendar-toggle').addEventListener('click', toggleCalendar);
  $('#settings-toggle').addEventListener('click', openSettings);
  const overlay = $('#overlay');
  overlay.addEventListener('pointerdown', event => {
    backdropPointer = event.target === overlay && event.isPrimary && event.button === 0 ? event.pointerId : null;
    if (backdropPointer !== null) overlay.setPointerCapture(backdropPointer);
  });
  overlay.addEventListener('pointercancel', () => { backdropPointer = null; });
  overlay.addEventListener('click', event => {
    const backdropClick = event.target === overlay && backdropPointer !== null;
    backdropPointer = null;
    if (!backdropClick) return;
    event.preventDefault(); event.stopPropagation();
    closeSheet();
  });
  document.addEventListener('keydown', hotkeys);
  document.addEventListener('visibilitychange', () => {
    sky?.hold(document.hidden || $('#journal-content').hidden);
    if (!document.hidden) checkClock();
  });
  window.addEventListener('focus', checkClock);
  if (hasBridge) {
    window.addEventListener('daytoday-background', suspendJournal);
    window.addEventListener('daytoday-foreground', resumeJournal);
    window.addEventListener('daytoday-journal-changed', () => { if (!authenticating && !nativeStatus?.locked) void refresh(); });
    window.addEventListener('daytoday-show-today', () => { calendarMode = widgetMode = false; viewDate = today; closeSheet({ restore: false }); openToday(); });
  }
  if (isIOS()) {
    window.addEventListener('pagehide', suspendJournal);
    window.addEventListener('pageshow', event => { if (event.persisted) resumeJournal(); });
  }
  setInterval(checkClock, 30000);
  showGate({ message: '正在打开日记…' });
  void refresh({ reset: true });
}

function renderWidgets(main) {
  const day = state.days[today] || EMPTY_DAY;
  const weather = weatherInfo(day.feeling);
  const mood = weather?.id || 'sunny';
  const paint = horizontalSky(mood, weatherInfo(day.ending)?.id || mood);
  ensureSky(day.feeling, day.ending);
  main.replaceChildren(el('p', { class: 'date-label', text: '小组件预览' }));
  const small = el('article', { class: 'widget widget-small', 'aria-label': '小尺寸日记小组件' });
  small.style.setProperty('--widget-sky', paint);
  if (weather) small.append(icon(weather.glyph));
  small.append(el('p', { class: 'widget-heading' }, [el('span', { class: 'lead', text: weather ? '今天是' : '今天的心情' }), weather ? el('strong', { text: weather.name }) : null]));
  const items = day.items || EMPTY_ITEMS;
  const next = items.find(item => item.kind === 'intention' && !item.done);
  if (next) small.append(el('div', { class: 'widget-next' }, [el('button', { class: 'widget-next-task', type: 'button', onClick: async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { if (accept(await journal.change('ToggleItem', demo, today, next.id))) renderMain(); }
    catch (error) { showToast(error.message); }
    finally { button.disabled = false; }
  }, text: next.text }), el('span', { class: 'widget-meta', text: `星期${'日一二三四五六'[parseDate(today).getDay()]} · ${pluralDone(intentions(day))}` })]));
  else small.append(el('p', { class: 'widget-next', text: weather ? '今天的事，慢慢来。' : '今天的心情怎么样？' }));
  main.append(small, el('p', { class: 'widget-caption', text: 'Day to Day' }));
  const wide = el('article', { class: 'widget widget-wide', 'aria-label': '中尺寸日记小组件' });
  wide.style.setProperty('--widget-sky', paint);
  wide.append(el('p', { class: 'date-label', text: dateText(today) }));
  const sentence = el('p', { class: 'widget-sentence' });
  sentence.append(el('span', { class: 'lead', text: weather ? '今天是' : '今天的心情怎么样？' }));
  if (weather) sentence.append(icon(weather.glyph), el('strong', { text: weather.name }), el('span', { class: 'lead', text: '。' }));
  for (const [kind, label] of [['intention', '还有：'], ['remember', '别忘了：']]) {
    const pending = items.filter(item => item.kind === kind && !item.done);
    if (pending.length) appendPhrase(sentence, pending, label, item => {
      const task = renderTaskRow(item, today); task.classList.add('widget-task'); return task;
    });
  }
  wide.append(sentence);
  const completed = items.filter(item => item.done);
  if (completed.length) wide.append(el('p', { class: 'widget-completed' }, [sticker('check'), '做完的：', el('span', { text: completed.map(item => item.text).join('、') })]));
  main.append(wide, el('p', { class: 'widget-caption', text: 'Day to Day' }));
  $('#bottom-actions').append(makeButton('今天', 'arrowDown', openToday));
}

initialize();
