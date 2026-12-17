'use strict';

// Pure placement for her panels, in DIP. workArea is the display's work area; foreground is the foreground window's
// DIP rect (or null); taken are the bounds of panels already open, so a new one cascades instead of stacking exactly.
const MARGIN = 24;
const GAP = 16;
const CASCADE = 32;
const START_HEIGHT = 240;
const MAX_HEIGHT_SHARE = 0.8;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, hi));

function fitInside(rect, area) {
  const width = Math.min(rect.width, area.width), height = Math.min(rect.height, area.height);
  return { x: Math.round(clamp(rect.x, area.x, area.x + area.width - width)), y: Math.round(clamp(rect.y, area.y, area.y + area.height - height)),
    width: Math.round(width), height: Math.round(height) };
}

const maxHeight = area => Math.max(120, Math.floor(area.height * MAX_HEIGHT_SHARE));

function anchor(place, width, height, area, foreground) {
  if (place === 'center') return { x: area.x + (area.width - width) / 2, y: area.y + (area.height - height) / 2 };
  if (place === 'beside-window' && foreground && foreground.width > 0 && foreground.height > 0) {
    const right = area.x + area.width - (foreground.x + foreground.width), left = foreground.x - area.x;
    const y = foreground.y;
    if (right >= width + GAP) return { x: foreground.x + foreground.width + GAP, y };
    if (left >= width + GAP) return { x: foreground.x - GAP - width, y };
    // No room beside it: inside its roomier edge.
    return right >= left ? { x: area.x + area.width - MARGIN - width, y } : { x: area.x + MARGIN, y };
  }
  // beside-stella (and beside-window with no foreground window): the top-right area of her display.
  return { x: area.x + area.width - MARGIN - width, y: area.y + MARGIN * 3 };
}

function placePanel({ width, place, workArea, foreground = null, taken = [], height = START_HEIGHT }) {
  const h = Math.min(height, maxHeight(workArea));
  let { x, y } = anchor(place, width, h, workArea, foreground);
  // Cascade down-left past any open panel sitting at the same spot.
  for (let i = 0; i < 8 && taken.some(t => Math.abs(t.x - x) < CASCADE / 2 && Math.abs(t.y - y) < CASCADE / 2); i++) {
    x -= CASCADE; y += CASCADE;
  }
  return fitInside({ x, y, width, height: h }, workArea);
}

// Content height reported by the page: keep the top, grow down, stay inside the work area.
function fitHeight(bounds, contentHeight, workArea) {
  const height = clamp(Math.ceil(contentHeight), 80, maxHeight(workArea));
  return fitInside({ ...bounds, height }, workArea);
}

module.exports = { placePanel, fitHeight, maxHeight, START_HEIGHT };
