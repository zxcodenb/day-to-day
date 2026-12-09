import { currentWeatherLocation, fetchCurrentWeather, isWeatherLocation, searchWeatherLocations } from './weather.js';
import { swatch, isDark } from './assets/color.js';
import { GLYPHS, STICKERS as ART_STICKERS } from './assets/art.js';
import { makeSky } from './assets/sky.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const WEATHER = [
  { id: 'sunny', name: '晴天', meaning: '明朗、有劲', glyph: 'sun' },
  { id: 'clear', name: '多云', meaning: '平稳、心里有底', glyph: 'clear' },
  { id: 'cloudy', name: '阴天', meaning: '一般、还行', glyph: 'cloud' },
  { id: 'hazy', name: '雾天', meaning: '迷糊、有点累', glyph: 'haze' },
  { id: 'snowy', name: '雪天', meaning: '慢下来、不想动', glyph: 'snowflake' },
  { id: 'rainy', name: '雨天', meaning: '低落、难过', glyph: 'umbrella' },
  { id: 'stormy', name: '雷雨', meaning: '喘不过气', glyph: 'bolt' },
];
const STICKERS = [
  ['phone', '手机'], ['gift', '礼物'], ['shoe', '跑步'], ['tooth', '牙医'],
  ['book', '书'], ['coffee', '咖啡'], ['heart', '爱心'], ['home', '家'],
  ['bag', '包'], ['dumbbell', '运动'], ['bowl', '吃饭'], ['sparkle', '闪光'],
  ['music', '音乐'], ['plane', '飞机'], ['car', '开车'], ['leaf', '散步'],
  ['pill', '吃药'], ['pin', '地点'], ['person', '朋友'], ['laptop', '电脑'],
  ['camera', '拍照'], ['paw', '宠物'], ['laundry', '洗衣'], ['calendar', '日历'],
  ['send', '消息'], ['cake', '蛋糕'], ['water', '喝水'], ['money', '购物'],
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
const icon = (name, cls = 'gly') => {
  const glyph = GLYPHS[name];
  if (!glyph) return el('span', { class: cls, 'aria-hidden': 'true' });
  const body = glyph.filled
    ? `<path d="${glyph.d}" fill="currentColor" fill-rule="evenodd" stroke="currentColor" stroke-width="${.4 * glyph.thicken}" stroke-linejoin="round" stroke-linecap="round"/>`
    : `<path d="${glyph.d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  return el('svg', { class: cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', html: body });
};
const sticker = (key, cls = 'stk') => {
  const aliases = { coffee: 'cup', bowl: 'fork', sparkles: 'sparkle' };
  const art = ART_STICKERS[aliases[key] || key] || ART_STICKERS.sparkle;
  return el('svg', { class: cls, viewBox: '0 0 24 24', style: `--tilt:${art.tilt}deg`, 'aria-hidden': 'true', html: `<g stroke-linecap="round" stroke-linejoin="round">${art.svg}</g>` });
};
const safeString = (value) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const initialParameters = new URLSearchParams(location.search);
let state, today, yesterday, demo = initialParameters.has('demo') || document.documentElement.dataset.demo === 'true';
let widgetMode = initialParameters.get('view') === 'widgets';
let viewDate, calendarMode = false, openModal = null, lastFocus = null, toastTimer;
let sky, deletionArmed = false;
const WEATHER_LOCATION_KEY = 'daytoday-weather-location-v1';
let weatherLocation, liveWeather, weatherLoading = false, weatherLocating = false, weatherError = '', weatherAttemptAt = 0, weatherRevision = 0;

// Native builds call the Go service. A browser can open the same UI using
// its own local journal; demo changes are held in memory in both runtimes.
let browserDemo;
const journal = {
  async load(isDemo) {
    if (window.mygo?.call) return window.mygo.call('Journal.Load', isDemo);
    if (isDemo) {
      browserDemo ||= await fetch('./assets/demo.json').then(r => {
        if (!r.ok) throw new Error('示例日记暂时打不开');
        return r.json();
      });
      return structuredClone(browserDemo);
    }
    const saved = localStorage.getItem('daytoday-web-journal-v1');
    const localState = saved ? JSON.parse(saved) : {
      version: 1, days: {}, settings: { textSize: 'standard', reducedMotion: false, notifications: false },
    };
    if (localState.version !== 1 || !localState.days || !localState.settings) throw new Error('日记格式不正确，原始内容已保留');
    const date = logicalDate();
    return { ...localState, today: date, yesterday: prevDate(date), demo: false };
  },
  async change(method, ...args) {
    if (window.mygo?.call) return window.mygo.call(method, ...args);
    const [isDemo, date] = args;
    const arg = method === 'Journal.SaveSettings' ? date : args[2];
    const next = structuredClone(state);
    const localToday = isDemo ? '2026-12-09' : logicalDate();
    const past = prevDate(localToday);
    if (method === 'Journal.SaveSettings') {
      if (!['standard', 'large'].includes(arg.textSize)) throw new Error('字号设置不正确');
      next.settings = { ...arg };
    } else {
      const stored = next.days[date];
      if (method !== 'Journal.AddReflection') {
        if (date !== localToday && (date !== past || method === 'Journal.SetFeeling' || (method === 'Journal.SaveItem' && !arg.id))) throw new Error('这一天已封存，可以写下回顾');
        if (!stored && date !== localToday) throw new Error('这一天没有记录');
      }
      const day = stored || { date, feeling: '', ending: '', note: '', items: [], reflections: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      switch (method) {
        case 'Journal.SetFeeling':
          if (!weatherInfo(arg)) throw new Error('请选择一种天气');
          if (args[3]) { if (!day.feeling) throw new Error('先选今天的心情'); day.ending = arg; }
          else day.feeling = arg;
          break;
        case 'Journal.SaveItem': {
          if (!day.feeling) throw new Error('先选今天的心情');
          if (!arg.text.trim() || [...arg.text].length > 120) throw new Error('每件事需要 1 到 120 个字');
          if (!['intention', 'remember'].includes(arg.kind)) throw new Error('事项类型不正确');
          if (arg.reminder && !arg.time) throw new Error('请先设置提醒时间');
          if (arg.id) {
            const item = day.items.find(i => i.id === arg.id);
            if (!item) throw new Error('找不到这件事');
            Object.assign(item, arg);
          } else {
            if (day.items.length >= 50) throw new Error('今天已经写了 50 件事');
            day.items.push({ ...arg, id: crypto.randomUUID(), done: false });
          }
          break;
        }
        case 'Journal.ToggleItem': {
          const item = day.items.find(i => i.id === arg);
          if (!item) throw new Error('找不到这件事');
          item.done = !item.done; break;
        }
        case 'Journal.DeleteItem': {
          const index = day.items.findIndex(i => i.id === arg);
          if (index < 0) throw new Error('找不到这件事');
          day.items.splice(index, 1); break;
        }
        case 'Journal.SaveNote':
          if (!day.feeling) throw new Error('先选今天的心情');
          if ([...arg].length > 2000) throw new Error('最多 2000 个字');
          day.note = arg.trim(); break;
        case 'Journal.AddReflection':
          if (!stored || date >= localToday || !arg.trim() || [...arg].length > 2000) throw new Error('请选择有记录的往日，写下 1 到 2000 字的回顾');
          day.reflections.push({ id: crypto.randomUUID(), text: arg.trim(), createdAt: new Date().toISOString() }); break;
        default: throw new Error('操作不可用');
      }
      day.updatedAt = new Date().toISOString();
      next.days[date] = day;
    }
    const result = { ...next, today: localToday, yesterday: past, demo: isDemo };
    if (isDemo) browserDemo = structuredClone(result);
    else localStorage.setItem('daytoday-web-journal-v1', JSON.stringify({ version: next.version, days: next.days, settings: next.settings }));
    return result;
  },
};
function logicalDate(date = new Date()) { const d = new Date(date); if (d.getHours() < 4) d.setDate(d.getDate() - 1); return dateKey(d); }
function dateKey(date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`; }
function prevDate(key) { const d = parseDate(key); d.setDate(d.getDate() - 1); return dateKey(d); }
function parseDate(key) { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); }
function pad(value) { return String(value).padStart(2, '0'); }
function formatTime(value) { if (!value) return ''; const [h, m] = value.split(':').map(Number); return `${h}:${pad(m)}`; }
function pluralDone(day) { const items = (day?.items || []).filter(i => i.kind === 'intention'); return `${items.length} 件中做完 ${items.filter(i => i.done).length} 件`; }
function dateText(key, long = true) {
  const d = parseDate(key);
  const weekday = '日一二三四五六'[d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日${long ? ` 星期${weekday}` : ''}`;
}
function weatherInfo(key) { return WEATHER.find(w => w.id === key); }
function sentenceTemperature(feeling) { return feeling && weatherInfo(feeling) ? feeling : 'sunny'; }
function ensureSky(feeling = 'sunny', ending = '') {
  const fallback = $('#sky-fallback');
  const mood = sentenceTemperature(feeling);
  const day = `daytoday-${mood}${ending && ending !== mood ? `-to-${ending}` : ''}`;
  let palettes = { sunny: ['#ffe596', '#ff9e6e', '#ffc94d'], clear: ['#bfe2f6', '#bcebd4', '#9fd8f5'], cloudy: ['#d9dae2', '#cbc2e4', '#c9cbd6'], hazy: ['#eedfcb', '#ddb1ad', '#d9a6a4'], snowy: ['#e4eefa', '#c6d2f2', '#adc7ec'], rainy: ['#2f7a82', '#53719c', '#2a727b'], stormy: ['#3b3a8f', '#7a4be0', '#36348a'] };
  const p = palettes[mood] || palettes.sunny;
  const color = ending && palettes[ending] ? palettes[ending][1] : p[2];
  document.documentElement.style.setProperty('--mood', mood);
  fallback.style.background = `linear-gradient(to top, transparent 0%, var(--paper) 34%), radial-gradient(ellipse at 50% 100%, ${color} 0%, transparent 56%), linear-gradient(110deg, ${p[1]}, ${p[0]} 54%, ${p[2]})`;
  const items = currentDay()?.items?.filter(i => i.kind === 'intention') || [];
  const done = items.filter(i => i.done).length;
  const reach = .28 + (items.length ? done / items.length * .12 : 0);
  if (!sky) sky = makeSky($('#sky'), { leading: mood, trailing: ending || mood, reach, hour: 14.3, live: !state.settings.reducedMotion, grain: .014 });
  else {
    sky.live = !state.settings.reducedMotion;
    sky.set({ leading: mood, trailing: ending || mood, reach, instant: !!state.settings.reducedMotion });
  }
  fallback.hidden = !!sky;
  $('#sky').hidden = !sky;
  document.body.dataset.day = day;
}
function showToast(text) { const box = $('#toast'); box.textContent = text; box.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('visible'), 2350); }
function applySettings() {
  document.body.classList.toggle('large-text', state.settings.textSize === 'large');
  document.body.classList.toggle('reduced-motion', !!state.settings.reducedMotion || matchMedia('(prefers-reduced-motion: reduce)').matches);
  if (sky) { sky.live = !state.settings.reducedMotion; sky.set({ instant: !!state.settings.reducedMotion }); }
}
function currentDay() { return state.days[viewDate]; }
function canCorrectDate(date) { return date === today || date === yesterday; }
function canMutateDay(date) { return canCorrectDate(date); }
function activeRoot() { return $('#main'); }
function onlineDay(day) { return !day || !day.items ? { items: [], reflections: [] } : day; }
function renderTaskRow(item, date) {
  // Inline spans allow a long Chinese task to wrap within the sentence.
  const button = el('span', { class: `task${item.done ? ' is-done' : ''}`, role: 'button', tabindex: '0', 'aria-label': `${item.done ? '标记未完成' : '标记完成'}：${item.text}`, 'aria-pressed': String(!!item.done) });
  const characters = [...item.text];
  button.append(el('span', { class: 'task-head' }, [sticker(item.done ? 'check' : item.sticker || 'sparkle'), el('span', { class: 'item-text', text: characters[0] || '' })]));
  button.append(el('span', { class: 'item-text', text: characters.slice(1).join('') }));
  if (item.time) button.append(el('span', { class: 'item-time', text: ' ' + formatTime(item.time) }));
  if (item.reminder && item.time) button.append(icon('bell', 'gly reminder-glyph'));
  const editable = canCorrectDate(date);
  let longPressed = false;
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); button.click(); }
    else if (event.key === 'F2' && editable) { event.preventDefault(); openItemSheet(date, item); }
  });
  button.addEventListener('click', async () => {
    if (longPressed) { longPressed = false; return; }
    if (!editable) { openReflectionSheet(date); return; }
    try {
      button.classList.add('is-popping');
      const result = await journal.change('Journal.ToggleItem', demo, date, item.id);
      accept(result); renderMain();
    } catch (error) { showToast(error.message); }
  });
  button.addEventListener('contextmenu', e => { e.preventDefault(); if (editable) openItemSheet(date, item); });
  let pressTimer;
  button.addEventListener('pointerdown', event => { if (event.button === 0 && editable) pressTimer = setTimeout(() => { longPressed = true; openItemSheet(date, item); }, 540); });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(type, () => clearTimeout(pressTimer));
  return button;
}
function addInline(kind, date) {
  const button = el('button', { class: 'inline-plus', type: 'button', 'aria-label': kind === 'remember' ? '添加别忘了' : '添加想做的事' }, icon('plus'));
  button.addEventListener('click', e => { e.stopPropagation(); openItemSheet(date, null, kind); });
  return button;
}
function weatherSettingsValue() {
  if (weatherLocating) return '正在获取位置…';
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
function updateWeatherSettings() {
  $$('[data-weather-setting]').forEach(renderWeatherSettings);
  const details = $('#sheet [data-weather-details]');
  if (details) details.textContent = weatherLocation
    ? liveWeather ? `${weatherLocation.name} · ${liveWeather.name} ${Math.round(liveWeather.temperature)}°C` : weatherLoading ? '天气更新中…' : weatherError || `${weatherLocation.name} · 天气暂不可用`
    : weatherLocating ? '正在获取当前位置…' : weatherError || '尚未设置天气位置';
}
function getCurrentWeatherLocation() {
  return currentWeatherLocation({
    platform: window.mygo?.platform,
    nativeCurrentLocation: () => window.mygo.call('Journal.CurrentWeatherLocation'),
  });
}
async function requestStartupWeatherLocation() {
  if (weatherLocating || demo) return;
  const savedLocation = weatherLocation;
  weatherLocating = true; weatherError = '';
  updateWeatherSettings();
  try {
    const place = await getCurrentWeatherLocation();
    if (!isWeatherLocation(place)) throw new Error('定位服务返回了无效位置');
    weatherLocation = place;
    try { localStorage.setItem(WEATHER_LOCATION_KEY, JSON.stringify(place)); }
    catch { /* Weather still works for this launch when storage is unavailable. */ }
  } catch (error) {
    weatherError = error.message;
    weatherLocation = savedLocation;
  } finally { weatherLocating = false; updateWeatherSettings(); }
  if (weatherLocation) await refreshLiveWeather(true);
}
async function refreshLiveWeather(force = false) {
  if (!weatherLocation || (!force && (document.hidden || weatherLoading || Date.now() - weatherAttemptAt < 15 * 60 * 1000))) return;
  const revision = ++weatherRevision;
  weatherAttemptAt = Date.now();
  weatherLoading = true; liveWeather = null; weatherError = '';
  updateWeatherSettings();
  try {
    const result = await fetchCurrentWeather(weatherLocation);
    if (revision === weatherRevision) liveWeather = result;
  } catch (error) {
    if (revision === weatherRevision) weatherError = error.message;
  } finally {
    if (revision === weatherRevision) {
      weatherLoading = false;
      updateWeatherSettings();
    }
  }
}
function openWeatherLocationSheet() {
  openSheet({ title: '天气', className: 'form-sheet', render(sheet) {
    let operation = 0;
    const isActive = control => !$('#overlay').hidden && sheet.contains(control);
    const summary = weatherLocation
      ? liveWeather ? `${weatherLocation.name} · ${liveWeather.name} ${Math.round(liveWeather.temperature)}°C` : weatherLoading ? '天气更新中…' : weatherError || `${weatherLocation.name} · 天气暂不可用`
      : weatherLocating ? '正在获取当前位置…' : weatherError || '尚未设置天气位置';
    sheet.append(el('p', { class: 'weather-details', 'data-weather-details': true, text: summary }));
    if (liveWeather) sheet.append(el('p', { class: 'date-label', text: `更新于 ${new Date(liveWeather.updatedAt).toLocaleString('zh-CN', { timeZone: liveWeather.timezone, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` }));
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
function createWeatherInline(date, day, editable) {
  const group = el('span', { class: 'weather-inline' });
  if (!day.feeling) {
    group.append(el('button', { type: 'button', class: 'weather-inline', 'aria-label': '选择今天的心情', text: '心情' }));
    if (editable) group.firstElementChild.addEventListener('click', () => openWeatherSheet(date, false));
    else group.append(el('span', { class: 'lead', text: '未记录' }));
    return group;
  }
  const info = weatherInfo(day.feeling);
  const button = el(date === today ? 'button' : 'span', { class: 'weather-inline', type: date === today ? 'button' : null, 'aria-label': date === today ? `${info.name}，点击更改` : info.name });
  button.append(icon(info.glyph), document.createTextNode(info.name));
  if (editable && date === today) button.addEventListener('click', () => openWeatherSheet(date, false));
  group.append(button, el('span', { class: 'punct', text: '。' }));
  return group;
}
function splitItems(day) { return { intention: day.items.filter(i => i.kind === 'intention'), remember: day.items.filter(i => i.kind === 'remember') }; }
function renderSentence(date, day, editable) {
  const sentence = el('p', { class: 'sentence' });
  sentence.append(el('span', { class: 'lead', text: date === today ? '今天心情是' : '那天心情是' }), createWeatherInline(date, day, editable));
  const { intention, remember } = splitItems(day);
  const renderList = (items, kind, label) => {
    if (!items.length && date !== today) return;
    sentence.append(document.createTextNode(' '), el('span', { class: 'lead phrase-label', text: label }));
    items.forEach((item, index) => {
      if (index) sentence.append(el('span', { class: 'punct', text: '、' }));
      sentence.append(renderTaskRow(item, date));
    });
    const tail = el('span', { class: 'phrase-tail' });
    if (date === today) tail.append(addInline(kind, date));
    tail.append(el('span', { class: 'punct', text: '。' }));
    sentence.append(tail);
  };
  renderList(intention, 'intention', date === today ? '打算：' : '原本打算：');
  renderList(remember, 'remember', '别忘了:');
  return sentence;
}
function renderEnding(day) {
  if (!day.ending || !weatherInfo(day.ending)) return null;
  const info = weatherInfo(day.ending);
  const line = el('p', { class: 'ending-line' });
  line.append(el('span', { text: '一天结束时' }), icon(info.glyph), el('span', { text: info.name + '。' }));
  return line;
}
function renderReflections(day) {
  if (!day.reflections?.length) return null;
  const box = el('section', { class: 'reflections', 'aria-label': '往日回顾' });
  for (const note of day.reflections) {
    const item = el('article', { class: 'reflection' });
    item.append(el('div', { class: 'reflection-date', text: new Date(note.createdAt).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' }) }));
    item.append(el('p', { class: 'reflection-text', text: safeString(note.text) }));
    box.append(item);
  }
  return box;
}
function makeButton(label, glyph, fn, cls = 'fab') {
  const b = el('button', { type: 'button', class: cls, 'aria-label': label });
  b.append(icon(glyph));
  if (cls !== 'fab add-fab') b.append(document.createTextNode(label));
  b.addEventListener('click', fn);
  return b;
}
function renderMain() {
  const main = activeRoot();
  main.classList.toggle('calendar-view', calendarMode);
  main.classList.toggle('widgets-view', widgetMode);
  document.body.classList.toggle('showing-calendar', calendarMode);
  $('#calendar-toggle').replaceChildren(icon(calendarMode ? 'xmark' : 'calendar'));
  $('#settings-toggle').replaceChildren(icon('sliders'));
  $('#bottom-actions').replaceChildren();
  if (widgetMode) { renderWidgets(main); return; }
  if (calendarMode) { $('#calendar-toggle').setAttribute('aria-label', '关闭日历'); renderCalendar(main); return; }
  const date = viewDate || today;
  const isToday = date === today;
  const day = onlineDay(state.days[date]);
  const editable = canMutateDay(date);
  ensureSky(day.feeling || 'sunny', day.ending);
  main.replaceChildren();
  main.append(el('p', { class: 'date-label', text: dateText(date) }));
  if (day.feeling) main.append(renderSentence(date, day, editable));
  else if (isToday || (demo && date === today)) {
    const empty = el('section', { class: 'empty-sentence' });
    const sentence = el('p', { class: 'sentence' });
    sentence.append(el('span', { class: 'lead', text: '今天的心情' }), document.createTextNode(' '));
    sentence.append(el('button', { class: 'weather-inline', type: 'button', 'aria-label': '选择今天的心情' }, [icon('sun'), document.createTextNode('怎么样？')]));
    sentence.lastChild.addEventListener('click', () => openWeatherSheet(date, false));
    empty.append(sentence);
    if (isToday) empty.append(el('div', { class: 'empty-actions' }, el('button', { class: 'text-button', type: 'button', onClick: () => openWeatherSheet(date, false) }, [icon('sun'), document.createTextNode('记录今天的心情')])));
    main.append(empty);
  } else main.append(el('p', { class: 'no-record', text: '这一天，留白。' }));
  if (day.note) main.append(el('p', { class: 'day-note', text: day.note }));
  const ending = renderEnding(day);
  if (ending) main.append(ending);
  const reflections = renderReflections(day);
  if (reflections) main.append(reflections);
  if (isToday && day.feeling) main.append(el('p', { class: 'written', text: `写于 ${timeWritten(day)} · ${pluralDone(day)}` }));
  if (isToday) {
    $('#bottom-actions').append(makeButton('添加', 'plus', () => day.feeling ? openKindSheet(date) : openWeatherSheet(date, false), 'fab add-fab'));
  } else {
    const actions = el('div', { class: 'past-actions' });
    actions.append(makeButton('今天', 'arrowDown', () => { viewDate = today; renderMain(); window.scrollTo(0, 0); }));
    if (state.days[date]) actions.append(makeButton('回顾', 'pen', () => openReflectionSheet(date)));
    $('#bottom-actions').append(actions);
    if (day.feeling) main.append(el('p', { class: 'written', text: `写于 ${timeWritten(day)} · ${pluralDone(day)}` }));
  }
  $('#calendar-toggle').setAttribute('aria-label', calendarMode ? '关闭日历' : '查看往日');
  $('#settings-toggle').setAttribute('aria-label', '设置');
}
function timeWritten(day) {
  if (demo) return day.createdAt?.slice(11, 16).replace(/^0/, '') || '9:46';
  const date = new Date(day.createdAt);
  return `${date.getHours()}:${pad(date.getMinutes())}`;
}
function fmtMonth(month) { return `${month.getFullYear()}-${pad(month.getMonth() + 1)}`; }
function monthName(month) { return `${month.getFullYear()}年 ${month.getMonth() + 1}月`; }
function renderCalendar(main) {
  ensureSky('sunny');
  main.replaceChildren();
  const allDates = Object.keys(state.days).sort();
  let first = today;
  if (allDates.length) first = allDates[0];
  const firstDate = parseDate(first);
  const cursor = new Date(firstDate.getFullYear(), firstDate.getMonth(), 1, 12);
  const end = parseDate(today);
  const months = [];
  while (cursor <= end && months.length < 180) {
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
    const monthDates = allDates.map(parseDate).filter(d => d.getFullYear() === month.getFullYear() && d.getMonth() === month.getMonth());
    const count = monthDates.length;
    let summary = count === 0 ? '还没有记录' : `写了 ${count} 天 · 大多是${mostFrequent(monthDates.map(d => weatherInfo(state.days[dateKey(d)]?.feeling)?.name).filter(Boolean))}`;
    if (fmtMonth(month) === fmtMonth(end)) summary = `目前写了 ${count} 天`;
    section.append(el('p', { class: 'month-summary', text: summary }));
    const grid = el('div', { class: 'month-grid', role: 'grid', 'aria-label': monthName(month) });
    const offset = new Date(month.getFullYear(), month.getMonth(), 1).getDay();
    for (let i = 0; i < offset; i++) grid.append(el('span', { 'aria-hidden': 'true' }));
    const maxDay = fmtMonth(month) === fmtMonth(end) ? end.getDate() : new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    for (let n = 1; n <= maxDay; n++) {
      const key = `${month.getFullYear()}-${pad(month.getMonth() + 1)}-${pad(n)}`;
      const day = state.days[key];
      const isToday = key === today;
      const button = el('button', { type: 'button', class: `calendar-day${day?.feeling ? '' : ' empty'}${isToday ? ' today' : ''}${day?.feeling && isDark(day.feeling) ? ' dark' : ''}`, text: String(n), 'aria-label': `${dateText(key)}${day?.feeling ? `，${weatherInfo(day.feeling)?.name}` : '，没有记录'}`, 'aria-current': isToday ? 'date' : null });
      if (day?.feeling && weatherInfo(day.feeling)) button.style.background = swatch(day.feeling, day.ending);
      button.addEventListener('click', () => { viewDate = key; calendarMode = false; renderMain(); $('#main').scrollTop = 0; window.scrollTo({ top: 0, behavior: 'smooth' }); });
      grid.append(button);
    }
    section.append(grid);
    monthsContainer.append(section);
  }
  main.append(monthsContainer);
  const todayButton = el('button', { type: 'button', class: 'fab', onClick: () => { viewDate = today; calendarMode = false; renderMain(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, [document.createTextNode('今天'), icon('arrowDown')]);
  $('#bottom-actions').append(todayButton);
}
function mostFrequent(items) {
  if (!items.length) return '';
  const counts = new Map();
  for (const item of items) counts.set(item, (counts.get(item) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0] || '';
}
function accept(result) {
  if (!result) return;
  const data = result.state || result;
  state = { version: data.version, days: data.days, settings: data.settings };
  today = result.today || today || logicalDate();
  yesterday = result.yesterday || prevDate(today);
  demo = result.demo ?? demo;
  if (!viewDate || viewDate === 'startup-today') viewDate = today;
  applySettings();
}
function closeSheet({ restore = true } = {}) {
  const overlay = $('#overlay');
  if (overlay.hidden) return;
  const sheet = $('#sheet');
  document.body.classList.remove('modal-open');
  $('#main').inert = false;
  $('#toolbar').inert = false;
  $('#bottom-actions').inert = false;
  $('#overlay').hidden = true;
  openModal = null;
  if (restore) lastFocus?.focus?.({ preventScroll: true });
}
function openSheet({ title, className = '', render, onClose }) {
  closeSheet({ restore: false });
  lastFocus = document.activeElement;
  const overlay = $('#overlay'), sheet = $('#sheet');
  sheet.replaceChildren();
  sheet.className = `sheet ${className}`.trim();
  if (title) sheet.append(el('h2', { id: 'sheet-title', text: title }));
  const closeButton = el('button', { type: 'button', class: 'sheet-close', 'aria-label': '关闭' }, icon('xmark'));
  closeButton.addEventListener('click', () => { onClose?.(); closeSheet(); });
  sheet.append(closeButton);
  render?.(sheet);
  overlay.hidden = false;
  document.body.classList.add('modal-open');
  openModal = { onClose };
  $('#main').inert = true;
  $('#toolbar').inert = true;
  $('#bottom-actions').inert = true;
  requestAnimationFrame(() => { const first = sheet.querySelector('textarea, input, [aria-checked="true"], button, select, [tabindex="0"]'); (first || sheet).focus?.({ preventScroll: true }); });
}
function openWeatherSheet(date, ending) {
  const selectedDay = onlineDay(state.days[date]);
  const selected = ending ? selectedDay.ending : selectedDay.feeling;
  openSheet({ title: ending ? '一天结束时，是什么天气？' : '今天的心情，是什么天气？', className: 'weather-sheet', render(sheet) {
    const grid = el('div', { class: `weather-grid${selected ? ' has-selection' : ''}`, role: 'radiogroup', 'aria-label': '选择今天的心情' });
    for (const weather of WEATHER) {
      const option = el('button', { class: 'weather-option', type: 'button', role: 'radio', 'aria-checked': String(weather.id === selected) });
      const color = weather.id === 'sunny' ? 'linear-gradient(145deg,#ffd766,#ffae7a)' : swatch(weather.id);
      const sw = el('span', { class: 'weather-swatch', style: `background:${color}` });
      if (isDark(weather.id)) sw.style.color = '#fff';
      sw.append(icon(weather.glyph));
      const copy = el('span', { class: 'weather-copy' }, [el('span', { class: 'weather-word', text: weather.name }), el('span', { class: 'weather-meaning', text: weather.meaning })]);
      option.append(sw, copy);
      option.addEventListener('click', async () => {
        try {
          const result = await journal.change('Journal.SetFeeling', demo, date, weather.id, ending);
          accept(result); renderMain(); closeSheet();
        } catch (error) { showToast(error.message); }
      });
      grid.append(option);
    }
    sheet.append(grid);
  }});
}
function openKindSheet(date) {
  openSheet({ title: '记下今天', className: 'form-sheet', render(sheet) {
    const menu = el('div', { class: 'menu-list' });
    const intention = el('button', { type: 'button' }, [sticker('sparkle'), document.createTextNode('打算做的事'), icon('plus')]);
    const remember = el('button', { type: 'button' }, [sticker('gift'), document.createTextNode('别忘了的事'), icon('plus')]);
    intention.addEventListener('click', () => openItemSheet(date, null, 'intention'));
    remember.addEventListener('click', () => openItemSheet(date, null, 'remember'));
    menu.append(intention, remember);
    const note = el('button', { type: 'button', onClick: () => openNoteSheet(date) }, [icon('pen'), document.createTextNode('写一句今天')]);
    const ending = el('button', { type: 'button', onClick: () => openWeatherSheet(date, true) }, [icon('moon'), document.createTextNode('一天结束的心情')]);
    menu.append(note, ending);
    sheet.append(menu);
  }});
}
function openItemSheet(date, item = null, defaultKind = 'intention') {
  if (!canCorrectDate(date)) return;
  const editingId = item?.id || '';
  let editorKind = item?.kind || defaultKind;
  let editorSticker = item?.sticker || (editorKind === 'remember' ? 'gift' : 'sparkle');
  deletionArmed = false;
  const restricted = !canCorrectDate(date);
  openSheet({ title: item ? '改一下' : '写下一件小事', className: 'form-sheet', render(sheet) {
    const segmented = el('div', { class: 'segmented', role: 'group', 'aria-label': '事项类型' });
    for (const [kind, label] of [['intention', '打算做'], ['remember', '别忘了']]) {
      const button = el('button', { type: 'button', class: editorKind === kind ? 'selected' : '', text: label });
      button.addEventListener('click', () => { editorKind = kind; $$('.segmented button', sheet).forEach(b => b.classList.toggle('selected', b === button)); });
      segmented.append(button);
    }
    const inputRow = el('div', { class: 'item-editor' });
    const current = el('span', { class: 'sticker-current', 'aria-label': '贴纸' }, sticker(editorSticker));
    const input = el('textarea', { class: 'item-input', rows: 2, maxlength: 120, placeholder: editorKind === 'remember' ? '别忘了什么？' : '今天想做什么？', 'aria-label': '今天想做什么？' });
    input.value = item?.text || '';
    input.addEventListener('input', () => { input.dataset.dirty = 'true'; });
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); form.requestSubmit(); } });
    inputRow.append(current, input);
    const stickerGrid = el('div', { class: 'sticker-picker', 'aria-label': '选一个贴纸' });
    STICKERS.forEach(([key, name]) => {
      const button = el('button', { type: 'button', class: key === editorSticker ? 'selected' : '', 'aria-label': name, title: name });
      button.append(sticker(key));
      button.addEventListener('click', () => {
        editorSticker = key;
        current.replaceChildren(sticker(key));
        $$('.sticker-picker button', sheet).forEach(b => b.classList.toggle('selected', b === button));
      });
      stickerGrid.append(button);
    });
    const timeRow = el('div', { class: 'field-row' });
    timeRow.append(el('span', {}, [icon('bell'), document.createTextNode('提醒时间')]));
    const timeField = el('span', { class: 'time-field' });
    const timeInput = el('input', { type: 'time', value: item?.time || '', 'aria-label': '提醒时间' });
    timeInput.value = item?.time || '';
    timeField.append(timeInput);
    const clearTime = el('button', { class: 'time-clear', type: 'button', 'aria-label': '清除时间' }, icon('xmark'));
    clearTime.addEventListener('click', () => { timeInput.value = ''; });
    timeField.append(clearTime);
    timeRow.append(timeField);
    const reminderRow = el('button', { class: 'field-row', type: 'button', role: 'switch', 'aria-checked': String(!!item?.reminder), disabled: restricted ? 'true' : null });
    reminderRow.append(el('span', {}, [icon('bell'), document.createTextNode('提前 15 分钟提醒')]));
    const switcher = el('span', { class: 'switch', 'aria-hidden': 'true' });
    reminderRow.append(switcher);
    reminderRow.addEventListener('click', () => { const on = reminderRow.getAttribute('aria-checked') === 'true'; reminderRow.setAttribute('aria-checked', String(!on)); });
    const error = el('p', { class: 'form-error', hidden: true, role: 'alert' });
    const form = el('form');
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const text = safeString(input.value.trim());
      if (!text) { error.hidden = false; error.textContent = '写下想做的事'; input.focus(); return; }
      if (reminderRow.getAttribute('aria-checked') === 'true' && !timeInput.value) { error.hidden = false; error.textContent = '请先设置提醒时间'; timeInput.focus(); return; }
      try {
        const result = await journal.change('Journal.SaveItem', demo, date, { id: editingId, text, sticker: editorSticker, kind: editorKind, time: timeInput.value, reminder: reminderRow.getAttribute('aria-checked') === 'true' });
        accept(result); closeSheet(); renderMain(); showToast('记下来了');
      } catch (err) { error.hidden = false; error.textContent = err.message; }
    });
    const actions = el('div', { class: 'sheet-actions' });
    if (item && !restricted) {
      const remove = el('button', { type: 'button', class: 'danger-button', 'aria-label': '删除事项' }, icon('xmark'));
      remove.addEventListener('click', async () => {
        if (!deletionArmed) { deletionArmed = true; remove.textContent = ''; remove.append(icon('check')); remove.setAttribute('aria-label', '确认删除'); showToast('再点一次删除'); return; }
        try { const result = await journal.change('Journal.DeleteItem', demo, date, item.id); accept(result); closeSheet(); renderMain(); }
        catch (err) { error.hidden = false; error.textContent = err.message; }
      });
      actions.append(remove);
    }
    const cancel = el('button', { class: 'secondary-button', type: 'button', text: '取消' });
    cancel.addEventListener('click', () => closeSheet());
    actions.append(cancel, el('button', { class: 'primary-button', type: 'submit', text: item ? '保存' : '记下来' }));
    form.append(segmented, inputRow, stickerGrid, timeRow, reminderRow, error, actions);
    sheet.append(form);
    requestAnimationFrame(() => input.focus({ preventScroll: true }));
  }});
}
function openNoteSheet(date) {
  const day = onlineDay(state.days[date]);
  openSheet({ title: '写一句今天', className: 'form-sheet', render(sheet) {
    const textarea = el('textarea', { class: 'note-input', maxlength: 2000, placeholder: '今天，过得怎么样？' });
    textarea.value = day.note || '';
    const counter = el('p', { class: 'month-summary', text: `${textarea.value.length} / 2000` });
    textarea.addEventListener('input', () => { counter.textContent = `${textarea.value.length} / 2000`; });
    const save = el('button', { class: 'primary-button', type: 'button', text: '保存' });
    save.addEventListener('click', async () => { try { accept(await journal.change('Journal.SaveNote', demo, date, textarea.value.trim())); closeSheet(); renderMain(); showToast('记下来了'); } catch (error) { showToast(error.message); } });
    sheet.append(textarea, counter, el('div', { class: 'sheet-actions' }, save));
    textarea.focus();
  }});
}
function openReflectionSheet(date) {
  openSheet({ title: '写一条回顾', className: 'form-sheet', render(sheet) {
    const textarea = el('textarea', { class: 'note-input', maxlength: 2000, placeholder: '现在想起来……' });
    const error = el('p', { class: 'form-error', hidden: true });
    const button = el('button', { class: 'primary-button', type: 'button', text: '保存回顾' });
    button.addEventListener('click', async () => {
      if (!textarea.value.trim()) { error.hidden = false; error.textContent = '写下想留下的回顾'; return; }
      try { accept(await journal.change('Journal.AddReflection', demo, date, textarea.value)); closeSheet(); renderMain(); showToast('回顾已保存'); }
      catch (err) { error.hidden = false; error.textContent = err.message; }
    });
    sheet.append(textarea, error, el('div', { class: 'sheet-actions' }, button));
  }});
}
async function exportJournal(format) {
  if (window.mygo?.call) {
    try { const file = await window.mygo.call('Journal.Export', demo, format); if (file) showToast('日记已导出'); }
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
  for (const date of Object.keys(data.days).sort()) {
    const day = data.days[date]; if (!day.feeling) continue;
    lines.push(`## ${date}`, '', `今天是${weatherInfo(day.feeling)?.name}。${day.ending ? `一天结束时是${weatherInfo(day.ending)?.name}。` : ''}`, '');
    for (const [kind, label] of [['intention', '打算'], ['remember', '别忘了']]) {
      const items = day.items.filter(x => x.kind === kind); if (!items.length) continue;
      lines.push(`### ${label}`, ''); for (const it of items) lines.push(`- [${it.done ? 'x' : ' '}] ${it.text}${it.time ? ` ${it.time}` : ''}`); lines.push('');
    }
    if (day.note) lines.push(day.note, '');
    for (const review of day.reflections || []) lines.push(`### 回顾 · ${review.createdAt.slice(0, 10)}`, '', review.text, '');
  }
  return lines.join('\n');
}
async function switchJournalMode() {
  const nextMode = !demo;
  try {
    const result = await journal.load(nextMode);
    closeSheet({ restore: false });
    accept(result); viewDate = today; calendarMode = false; widgetMode = false;
    const url = new URL(location.href);
    if (demo) url.searchParams.set('demo', '1'); else url.searchParams.delete('demo');
    url.searchParams.delete('view'); history.replaceState(null, '', url);
    renderMain(); window.scrollTo(0, 0);
  } catch (error) { showToast(error.message); }
}
function openSettings() {
  openSheet({ title: '设置', className: 'form-sheet', render(sheet) {
    const list = el('div', { class: 'settings-list' });
    const size = el('div', { class: 'field-row' });
    size.append(el('span', {}, [icon('document'), document.createTextNode('文字大小')]));
    const select = el('select', { 'aria-label': '文字大小' });
    for (const [value, label] of [['standard', '标准'], ['large', '大字']]) select.append(el('option', { value, text: label }));
    select.value = state.settings.textSize;
    select.addEventListener('change', async () => {
      const previous = state.settings.textSize;
      try { await saveSettings({ textSize: select.value }); renderMain(); }
      catch (error) { select.value = previous; showToast(error.message); }
    });
    size.append(select);
    const motion = settingsSwitch('减少动态效果', state.settings.reducedMotion, value => saveSettings({ reducedMotion: value }));
    const notifications = settingsSwitch('提醒通知', state.settings.notifications, async value => {
      if (value && window.mygo?.call) await window.mygo.call('Journal.RequestNotificationPermission');
      if (value && !window.mygo?.call) {
        if (!('Notification' in window) || await Notification.requestPermission() !== 'granted') throw new Error('通知权限尚未开启');
      }
      await saveSettings({ notifications: value });
    });
    list.append(size, motion, notifications);
    list.append(createWeatherSettingsAction());
    const section = el('div', { class: 'settings-section' });
    for (const [title, format] of [['导出 Markdown', 'md'], ['导出 JSON', 'json']]) {
      const action = el('button', { type: 'button', class: 'settings-action', onClick: () => exportJournal(format) }, [el('span', { text: title }), icon('arrowRight')]);
      section.append(action);
    }
    section.append(el('button', { type: 'button', class: 'settings-action', onClick: () => { closeSheet(); widgetMode = true; calendarMode = false; renderMain(); window.scrollTo(0, 0); } }, [el('span', { text: '小组件' }), icon('grid')]));
    if (viewDate === today && state.days[today]?.feeling) {
      section.append(el('button', { type: 'button', class: 'settings-action', onClick: () => openNoteSheet(today) }, [el('span', { text: '编辑今天的随记' }), icon('pen')]));
    }
    section.append(el('button', { type: 'button', class: 'settings-action', onClick: switchJournalMode }, [el('span', { text: demo ? '打开我的日记' : '查看截图示例' }), icon('arrowRight')]));
    sheet.append(list, section, el('p', { class: 'settings-footer', text: 'Day to Day · 0.1.0' }));
  }});
}
function settingsSwitch(label, checked, fn) {
  const row = el('button', { class: 'field-row', type: 'button', role: 'switch', 'aria-checked': String(checked) });
  row.append(el('span', { text: label }), el('span', { class: 'switch', 'aria-hidden': 'true' }));
  row.addEventListener('click', async () => {
    const previous = row.getAttribute('aria-checked');
    row.disabled = true;
    try { await fn(previous !== 'true'); row.setAttribute('aria-checked', String(previous !== 'true')); }
    catch (error) { row.setAttribute('aria-checked', previous); showToast(error.message); }
    finally { row.disabled = false; }
  });
  return row;
}
async function saveSettings(patch) {
  const result = await journal.change('Journal.SaveSettings', demo, { ...state.settings, ...patch });
  accept(result);
}
function hotkeys(e) {
  if (e.key === 'Escape' && openModal) { e.preventDefault(); const onClose = openModal.onClose; closeSheet(); onClose?.(); return; }
  if (openModal && e.key === 'Tab') {
    const focusable = $$('#sheet button:not([disabled]), #sheet input, #sheet textarea, #sheet select, #sheet a[href]');
    const first = focusable[0], last = focusable.at(-1);
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    return;
  }
  if (openModal || !(e.metaKey || e.ctrlKey) || e.altKey) return;
  if (e.key === '2') { e.preventDefault(); widgetMode = false; viewDate = today; calendarMode = !calendarMode; renderMain(); }
  else if (e.key === ',') { e.preventDefault(); openSettings(); }
  else if (e.key === 'n') { e.preventDefault(); if (state.days[today]?.feeling) openKindSheet(today); else openWeatherSheet(today, false); }
}
async function refresh() {
  try {
    const result = await journal.load(demo);
    accept(result);
    viewDate = today;
    if (!weatherLocation) {
      try {
        const saved = JSON.parse(localStorage.getItem(WEATHER_LOCATION_KEY));
        if (isWeatherLocation(saved)) weatherLocation = saved;
      } catch { /* A damaged weather preference must not prevent opening the journal. */ }
    }
    renderMain();
    if (!demo) void requestStartupWeatherLocation();
    else void refreshLiveWeather();
  } catch (error) {
    activeRoot().replaceChildren(el('p', { class: 'error-state', text: '今天的日记暂时打不开。' }), el('button', { class: 'primary-button', type: 'button', text: '再试一次', onClick: refresh }));
    showToast(error.message);
  }
}
$('#calendar-toggle').addEventListener('click', () => { widgetMode = false; calendarMode = !calendarMode; renderMain(); if (calendarMode) window.scrollTo({ top: 0, behavior: 'smooth' }); });
$('#settings-toggle').addEventListener('click', openSettings);
$('#overlay').addEventListener('pointerdown', e => { if (e.target === $('#overlay')) { const onClose = openModal?.onClose; closeSheet(); onClose?.(); } });
document.addEventListener('keydown', hotkeys);
async function checkDayRollover() {
  if (!demo && logicalDate() !== today) {
    const wasToday = viewDate === today;
    try { accept(await journal.load(false)); if (wasToday) viewDate = today; closeSheet(); renderMain(); }
    catch (error) { showToast(error.message); }
  }
  void refreshLiveWeather();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkDayRollover(); sky?.hold(document.hidden); });
window.addEventListener('focus', checkDayRollover);
setInterval(checkDayRollover, 30000);
if (window.mygo) {
  document.body.classList.add(['ios', 'android'].includes(window.mygo.platform) ? 'mobile' : 'desktop');
  document.body.dataset.platform = window.mygo.platform || 'mygo';
} else document.body.classList.add('browser');
void refresh();

function renderWidgets(main) {
  ensureSky(state.days[today]?.feeling || 'sunny', state.days[today]?.ending);
  main.replaceChildren();
  const day = onlineDay(state.days[today]);
  const weather = weatherInfo(day.feeling);
  main.append(el('p', { class: 'date-label', text: '小组件' }));
  const small = el('article', { class: 'widget widget-small', 'aria-label': '小尺寸日记小组件' });
  small.style.setProperty('--widget-sky', swatch(day.feeling || 'sunny', day.ending));
  if (weather) small.append(icon(weather.glyph));
  const heading = el('p', { class: 'widget-heading' }, [el('span', { class: 'lead', text: '心情是' }), el('strong', { text: weather?.name || '未记录' })]);
  small.append(heading);
  const next = day.items.find(i => i.kind === 'intention' && !i.done);
  if (next) small.append(el('button', { class: 'widget-next', type: 'button', onClick: async () => {
    try { accept(await journal.change('Journal.ToggleItem', demo, today, next.id)); renderMain(); }
    catch (error) { showToast(error.message); }
  } }, [el('span', { text: next.text }), el('span', { class: 'widget-meta', text: `星期${'日一二三四五六'[parseDate(today).getDay()]} · ${pluralDone(day)}` })]));
  else small.append(el('p', { class: 'widget-next', text: day.feeling ? '今天的事，慢慢来。' : '今天的心情怎么样？' }));
  main.append(small, el('p', { class: 'widget-caption', text: 'Day to Day' }));
  const wide = el('article', { class: 'widget widget-wide', 'aria-label': '中尺寸日记小组件' });
  wide.style.setProperty('--widget-sky', swatch(day.feeling || 'sunny', day.ending));
  wide.append(el('p', { class: 'date-label', text: dateText(today) }));
  const sentence = el('p', { class: 'widget-sentence' });
  sentence.append(el('span', { class: 'lead', text: '今天心情是' }));
  if (weather) sentence.append(icon(weather.glyph));
  sentence.append(el('strong', { text: weather?.name || '未记录' }), el('span', { class: 'lead', text: '。还有：' }));
  const pending = day.items.filter(i => !i.done);
  pending.forEach((item, index) => {
    if (item.kind === 'remember' && (index === 0 || pending[index - 1].kind !== 'remember')) sentence.append(el('span', { class: 'lead', text: '别忘了：' }));
    const task = renderTaskRow(item, today); task.classList.add('widget-task'); sentence.append(task);
    sentence.append(el('span', { class: 'lead', text: index < pending.length - 1 ? '、' : '。' }));
  });
  wide.append(sentence);
  const completed = day.items.filter(i => i.done);
  if (completed.length) wide.append(el('p', { class: 'widget-completed' }, [sticker('check'), document.createTextNode('做完的：'), el('span', { text: completed.map(i => i.text).join('、') })]));
  main.append(wide, el('p', { class: 'widget-caption', text: 'Day to Day' }));
  $('#bottom-actions').append(makeButton('今天', 'arrowDown', () => { widgetMode = false; viewDate = today; renderMain(); }));
}
