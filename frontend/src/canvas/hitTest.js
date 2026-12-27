export function screenToWorld(sx, sy, camera) {
  return {
    x: (sx - camera.x) / camera.zoom,
    y: (sy - camera.y) / camera.zoom,
  };
}

export function worldToScreen(wx, wy, camera) {
  return {
    x: wx * camera.zoom + camera.x,
    y: wy * camera.zoom + camera.y,
  };
}

export function normalizeRect(obj) {
  const x = obj.w >= 0 ? obj.x : obj.x + obj.w;
  const y = obj.h >= 0 ? obj.y : obj.y + obj.h;
  return { x, y, w: Math.abs(obj.w), h: Math.abs(obj.h) };
}

export function getResizeHandles(obj) {
  if (obj.type === 'connector') {
    return [
      { id: 'nw', x: obj.x, y: obj.y, cursor: 'grab' },
      { id: 'se', x: obj.x + obj.w, y: obj.y + obj.h, cursor: 'grab' },
    ];
  }
  const { x, y, w, h } = normalizeRect(obj);
  const mx = x + w / 2;
  const my = y + h / 2;
  return [
    { id: 'nw', x, y, cursor: 'nwse-resize' },
    { id: 'n', x: mx, y, cursor: 'ns-resize' },
    { id: 'ne', x: x + w, y, cursor: 'nesw-resize' },
    { id: 'e', x: x + w, y: my, cursor: 'ew-resize' },
    { id: 'se', x: x + w, y: y + h, cursor: 'nwse-resize' },
    { id: 's', x: mx, y: y + h, cursor: 'ns-resize' },
    { id: 'sw', x, y: y + h, cursor: 'nesw-resize' },
    { id: 'w', x, y: my, cursor: 'ew-resize' },
  ];
}

export function hitTestHandle(wx, wy, obj, zoom) {
  if (!obj) return null;
  const radius = 8 / zoom;
  const handles = getResizeHandles(obj);
  for (const h of handles) {
    if (Math.abs(wx - h.x) <= radius && Math.abs(wy - h.y) <= radius) {
      return h;
    }
  }
  return null;
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

export function hitTestObject(wx, wy, objects, zoom) {
  const nonFrames = [];
  const frames = [];
  for (let i = objects.length - 1; i >= 0; i--) {
    if (objects[i].type === 'frame') {
      frames.push(objects[i]);
    } else {
      nonFrames.push(objects[i]);
    }
  }
  const ordered = [...nonFrames, ...frames];
  const lineTol = Math.max(8 / zoom, 6);

  for (const obj of ordered) {
    if (obj.type === 'connector') {
      if (distToSegment(wx, wy, obj.x, obj.y, obj.x + obj.w, obj.y + obj.h) <= lineTol) {
        return obj;
      }
      continue;
    }

    const r = normalizeRect(obj);
    if (obj.type === 'ellipse') {
      const rx = Math.max(r.w / 2, 1);
      const ry = Math.max(r.h / 2, 1);
      const cx = r.x + rx;
      const cy = r.y + ry;
      const nx = (wx - cx) / rx;
      const ny = (wy - cy) / ry;
      if (nx * nx + ny * ny <= 1.05) {
        return obj;
      }
      continue;
    }

    if (obj.type === 'frame') {
      const pad = 10 / zoom;
      const inHeader = wx >= r.x && wx <= r.x + r.w && wy >= r.y - 24 / zoom && wy <= r.y + 8 / zoom;
      const nearBorder =
        wx >= r.x - pad &&
        wx <= r.x + r.w + pad &&
        wy >= r.y - pad &&
        wy <= r.y + r.h + pad &&
        !(wx > r.x + pad && wx < r.x + r.w - pad && wy > r.y + pad && wy < r.y + r.h - pad);
      const inside = wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h;
      if (inHeader || nearBorder || inside) {
        return obj;
      }
      continue;
    }

    if (wx >= r.x && wx <= r.x + r.w && wy >= r.y && wy <= r.y + r.h) {
      return obj;
    }
  }
  return null;
}

export function applyResize(orig, handleId, dx, dy) {
  if (orig.type === 'connector') {
    if (handleId === 'nw') {
      return {
        x: orig.x + dx,
        y: orig.y + dy,
        w: orig.w - dx,
        h: orig.h - dy,
      };
    }
    return {
      x: orig.x,
      y: orig.y,
      w: orig.w + dx,
      h: orig.h + dy,
    };
  }

  const minSize = 24;
  let left = orig.x;
  let top = orig.y;
  let right = orig.x + orig.w;
  let bottom = orig.y + orig.h;

  if (handleId.includes('w')) left = Math.min(orig.x + dx, right - minSize);
  if (handleId.includes('e')) right = Math.max(orig.x + orig.w + dx, left + minSize);
  if (handleId.includes('n')) top = Math.min(orig.y + dy, bottom - minSize);
  if (handleId.includes('s')) bottom = Math.max(orig.y + orig.h + dy, top + minSize);

  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top,
  };
}
