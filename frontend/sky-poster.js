import { css, palette } from './assets/color.js';

// A poster contains only dates and mood colours. Notes and tasks stay private.
export function drawSkyPoster(canvas, month, days, today, style) {
  const [year, index] = month.split('-').map(Number);
  const count = new Date(year, index, 0).getDate();
  const offset = new Date(year, index - 1, 1).getDay();
  const ctx = canvas.getContext('2d');
  const scale = canvas.width / 420;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = '#fbf7f0';
  ctx.fillRect(0, 0, 420, 560);
  ctx.fillStyle = '#1f1b16';
  ctx.textAlign = 'left';
  ctx.font = 'bold 29px -apple-system, sans-serif';
  ctx.fillText(`${year}年 ${index}月`, 38, 68);
  ctx.textAlign = 'center';
  ctx.font = '500 12px -apple-system, sans-serif';
  ctx.fillStyle = '#766f66';
  for (let col = 0; col < 7; col++) ctx.fillText('日一二三四五六'[col], 60 + col * 50, 112);
  for (let n = 1; n <= count; n++) {
    const date = `${month}-${String(n).padStart(2, '0')}`;
    if (date > today) break;
    const day = days[date], slot = offset + n - 1;
    const x = 39 + (slot % 7) * 50, y = 130 + Math.floor(slot / 7) * 50;
    ctx.beginPath();
    ctx.roundRect(x, y, 42, 42, 13);
    if (day?.feeling) {
      const morning = palette(day.feeling, style);
      const evening = day.ending ? palette(day.ending, style) : morning;
      const gradient = ctx.createLinearGradient(x + 12, y, x + 30, y + 42);
      gradient.addColorStop(0, css(morning.from));
      gradient.addColorStop(1, css(evening.to));
      ctx.fillStyle = gradient;
      ctx.fill();
      ctx.fillStyle = morning.isDark ? '#fff' : '#1f1b16';
    } else {
      ctx.strokeStyle = '#d8d2ca';
      ctx.stroke();
      ctx.fillStyle = '#938c82';
    }
    ctx.fillText(String(n), x + 21, y + 25);
  }
  const base = palette('sunny', style);
  const sky = ctx.createLinearGradient(0, 0, 420, 0);
  sky.addColorStop(0, css(base.leftDeep));
  sky.addColorStop(.45, css(base.glow));
  sky.addColorStop(1, css(base.rightDeep));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 432, 420, 128);
  const fade = ctx.createLinearGradient(0, 432, 0, 560);
  fade.addColorStop(0, '#fbf7f0');
  fade.addColorStop(1, '#fbf7f000');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 432, 420, 128);
  ctx.fillStyle = '#1f1b16';
  ctx.font = '600 15px -apple-system, sans-serif';
  ctx.fillText('Day to Day', 210, 520);
}
