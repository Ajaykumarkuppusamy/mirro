import { getResizeHandles, normalizeRect } from './hitTest.js';

const FONT_FAMILY = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

function drawRoundedRect(ctx, x, y, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth) {
  if (!text) return [];
  const paragraphs = String(text).split('\n');
  const lines = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function drawTextInBox(ctx, text, x, y, w, h, { color = '#0f172a', fontSize = 14, align = 'center', pad = 10, valign = 'middle' } = {}) {
  if (!text) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 2, y + 2, Math.max(w - 4, 0), Math.max(h - 4, 0));
  ctx.clip();

  ctx.fillStyle = color;
  ctx.font = `500 ${fontSize}px ${FONT_FAMILY}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';

  const lineHeight = fontSize * 1.35;
  const maxWidth = Math.max(w - pad * 2, 16);
  const lines = wrapText(ctx, text, maxWidth);
  const totalHeight = lines.length * lineHeight;

  let startY = y + pad;
  if (valign === 'middle') {
    startY = y + Math.max(pad, (h - totalHeight) / 2);
  }
  const textX = align === 'center' ? x + w / 2 : x + pad;

  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], textX, startY + i * lineHeight);
  }
  ctx.restore();
}

function drawGrid(ctx, width, height, camera) {
  const step = 32 * camera.zoom;
  if (step < 10) return;
  const offsetX = ((camera.x % step) + step) % step;
  const offsetY = ((camera.y % step) + step) % step;
  const dotRadius = Math.max(1, Math.min(1.5, camera.zoom));

  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  for (let x = offsetX; x < width; x += step) {
    for (let y = offsetY; y < height; y += step) {
      ctx.moveTo(x + dotRadius, y);
      ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}

function drawObject(ctx, obj, editingId, { lowDetail, skipText }) {
  const hideText = skipText || obj.id === editingId;
  const r = normalizeRect(obj);

  switch (obj.type) {
    case 'frame': {
      ctx.save();
      if (lowDetail) {
        ctx.fillStyle = 'rgba(241, 245, 249, 0.55)';
        ctx.fillRect(r.x, r.y, r.w, r.h);
      } else {
        drawRoundedRect(ctx, r.x, r.y, r.w, r.h, 8);
        ctx.fillStyle = 'rgba(241, 245, 249, 0.55)';
        ctx.fill();
      }
      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1.5;
      if (!lowDetail) ctx.setLineDash([6, 4]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      if (!lowDetail) ctx.setLineDash([]);
      if (!hideText) {
        ctx.fillStyle = '#334155';
        ctx.font = `600 13px ${FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(obj.text || 'Frame', r.x + 4, r.y - 6);
      }
      ctx.restore();
      break;
    }

    case 'sticky': {
      ctx.save();
      if (!lowDetail) {
        ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 4;
        drawRoundedRect(ctx, r.x, r.y, r.w, r.h, 6);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.shadowColor = 'transparent';
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 1.25;
        ctx.stroke();

        const fold = Math.min(16, r.w * 0.2, r.h * 0.2);
        ctx.beginPath();
        ctx.moveTo(r.x + r.w - fold, r.y + r.h);
        ctx.lineTo(r.x + r.w, r.y + r.h - fold);
        ctx.lineTo(r.x + r.w - fold, r.y + r.h - fold);
        ctx.closePath();
        ctx.fillStyle = '#fde047';
        ctx.fill();
      } else {
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = '#eab308';
        ctx.lineWidth = 1;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      }

      if (!hideText) {
        drawTextInBox(ctx, obj.text, r.x, r.y, r.w, r.h, {
          color: '#422006',
          fontSize: 14,
          align: 'left',
          valign: 'top',
          pad: 12,
        });
      }
      ctx.restore();
      break;
    }

    case 'rect': {
      ctx.save();
      if (lowDetail) {
        ctx.fillStyle = '#dbeafe';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      } else {
        drawRoundedRect(ctx, r.x, r.y, r.w, r.h, 6);
        ctx.fillStyle = '#dbeafe';
        ctx.fill();
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (!hideText) {
        drawTextInBox(ctx, obj.text, r.x, r.y, r.w, r.h, { color: '#1e3a8a', fontSize: 14 });
      }
      ctx.restore();
      break;
    }

    case 'ellipse': {
      ctx.save();
      const rx = Math.max(r.w / 2, 1);
      const ry = Math.max(r.h / 2, 1);
      const cx = r.x + rx;
      const cy = r.y + ry;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#dcfce7';
      ctx.fill();
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = lowDetail ? 1.5 : 2;
      ctx.stroke();
      if (!hideText) {
        drawTextInBox(ctx, obj.text, r.x + r.w * 0.1, r.y + r.h * 0.1, r.w * 0.8, r.h * 0.8, {
          color: '#14532d',
          fontSize: 14,
        });
      }
      ctx.restore();
      break;
    }

    case 'text': {
      if (!hideText) {
        drawTextInBox(ctx, obj.text || 'Text', r.x, r.y, r.w, r.h, {
          color: '#0f172a',
          fontSize: 16,
          align: 'left',
          valign: 'top',
          pad: 4,
        });
      }
      break;
    }

    case 'connector': {
      ctx.save();
      const x1 = obj.x;
      const y1 = obj.y;
      const x2 = obj.x + obj.w;
      const y2 = obj.y + obj.h;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = lowDetail ? 1.5 : 2.25;
      ctx.stroke();

      if (!lowDetail) {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const headLen = 12;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fillStyle = '#334155';
        ctx.fill();
      }

      if (!hideText && obj.text) {
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        ctx.font = `500 12px ${FONT_FAMILY}`;
        const metrics = ctx.measureText(obj.text);
        const bw = metrics.width + 10;
        const bh = 20;
        drawRoundedRect(ctx, mx - bw / 2, my - bh / 2, bw, bh, 4);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#0f172a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(obj.text, mx, my);
      }
      ctx.restore();
      break;
    }

    default:
      break;
  }
}

function drawSelection(ctx, obj, zoom, showHandles) {
  ctx.save();
  const invZoom = 1 / zoom;

  if (obj.type !== 'connector') {
    const r = normalizeRect(obj);
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.75 * invZoom;
    ctx.strokeRect(r.x - 1 * invZoom, r.y - 1 * invZoom, r.w + 2 * invZoom, r.h + 2 * invZoom);
  }

  if (showHandles) {
    const size = 8 * invZoom;
    const handles = getResizeHandles(obj);
    for (const h of handles) {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.5 * invZoom;
      ctx.fillRect(h.x - size / 2, h.y - size / 2, size, size);
      ctx.strokeRect(h.x - size / 2, h.y - size / 2, size, size);
    }
  }
  ctx.restore();
}

function drawCommentBadge(ctx, obj, count, zoom) {
  if (!count || count <= 0) return;
  const invZoom = 1 / Math.max(zoom, 0.35);
  let bx;
  let by;
  if (obj.type === 'connector') {
    bx = obj.x + obj.w / 2;
    by = obj.y + obj.h / 2 - 14 * invZoom;
  } else {
    const r = normalizeRect(obj);
    bx = r.x + r.w - 4 * invZoom;
    by = r.y - 4 * invZoom;
  }

  const label = String(count);
  const h = 18 * invZoom;
  ctx.save();
  ctx.font = `700 ${11 * invZoom}px ${FONT_FAMILY}`;
  const w = Math.max(h, ctx.measureText(label).width + 10 * invZoom);
  drawRoundedRect(ctx, bx - w / 2, by - h / 2, w, h, h / 2);
  ctx.fillStyle = '#d97706';
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.5 * invZoom;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, bx, by + 0.5 * invZoom);
  ctx.restore();
}

function drawCursors(ctx, cursors, camera) {
  for (const user of cursors) {
    if (!user.has_cursor) continue;
    const sx = user.x * camera.zoom + camera.x;
    const sy = user.y * camera.zoom + camera.y;
    const color = user.color || '#2563eb';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy + 16);
    ctx.lineTo(sx + 4.5, sy + 12);
    ctx.lineTo(sx + 10.5, sy + 12);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const label = user.role || 'peer';
    ctx.font = `600 11px ${FONT_FAMILY}`;
    const tw = ctx.measureText(label).width;
    const px = sx + 10;
    const py = sy + 14;
    const pw = tw + 10;
    const ph = 18;
    drawRoundedRect(ctx, px, py, pw, ph, 5);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + 5, py + ph / 2);
    ctx.restore();
  }
}

export function renderBoard(ctx, { width, height, camera, objects, selectedId, canEdit, editingId, cursors, commentCounts }) {
  ctx.save();
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, width, height);

  drawGrid(ctx, width, height, camera);

  // Viewport bounds in world space for spatial culling
  const margin = 40 / camera.zoom;
  const minX = -camera.x / camera.zoom - margin;
  const minY = -camera.y / camera.zoom - margin;
  const maxX = (width - camera.x) / camera.zoom + margin;
  const maxY = (height - camera.y) / camera.zoom + margin;

  const lowDetail = objects.length > 400 || camera.zoom < 0.55;
  const skipText = camera.zoom < 0.35;
  const drawOpts = { lowDetail, skipText };

  ctx.save();
  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.zoom, camera.zoom);

  const frames = [];
  const connectors = [];
  const foreground = [];

  let drawn = 0;
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const r = normalizeRect(obj);
    // Spatial culling: skip objects completely outside visible viewport
    if (r.x + r.w < minX || r.x > maxX || r.y + r.h + 24 < minY || r.y - 24 > maxY) {
      continue;
    }
    drawn++;
    if (obj.type === 'frame') frames.push(obj);
    else if (obj.type === 'connector') connectors.push(obj);
    else foreground.push(obj);
  }

  for (const obj of frames) drawObject(ctx, obj, editingId, drawOpts);
  for (const obj of connectors) drawObject(ctx, obj, editingId, drawOpts);
  for (const obj of foreground) drawObject(ctx, obj, editingId, drawOpts);

  if (commentCounts && commentCounts.size > 0 && !skipText) {
    for (const obj of frames) {
      const c = commentCounts.get(obj.id);
      if (c) drawCommentBadge(ctx, obj, c, camera.zoom);
    }
    for (const obj of connectors) {
      const c = commentCounts.get(obj.id);
      if (c) drawCommentBadge(ctx, obj, c, camera.zoom);
    }
    for (const obj of foreground) {
      const c = commentCounts.get(obj.id);
      if (c) drawCommentBadge(ctx, obj, c, camera.zoom);
    }
  }

  if (selectedId) {
    const selected = objects.find((o) => o.id === selectedId);
    if (selected) {
      drawSelection(ctx, selected, camera.zoom, canEdit);
    }
  }
  ctx.restore();

  drawCursors(ctx, cursors, camera);
  ctx.restore();

  return { drawn, total: objects.length };
}
