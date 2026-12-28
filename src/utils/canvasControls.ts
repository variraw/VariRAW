import { AppSettings } from '../types/settings';
import { getDevicePixelRatio } from './displayScale';

const WHEEL_ZOOM_SENSITIVITY = 0.002;
const TRACKPAD_ZOOM_BOOST = 5;
const MIN_CLICK_ZOOM = 1.05;
const CLICK_SLOP_PX = 5;

export type WheelGesture = { kind: 'zoom'; factor: number } | { kind: 'pan'; dx: number; dy: number };

export const interpretWheel = (
  event: WheelEvent,
  zoomSpeedMultiplier: number | undefined,
  canvasInputMode: AppSettings['canvasInputMode'],
): WheelGesture => {
  const isTrackpad = canvasInputMode === 'trackpad';
  const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
  if (event.ctrlKey || (!isTrackpad && !event.shiftKey && !event.altKey)) {
    const inputBoost = isTrackpad ? TRACKPAD_ZOOM_BOOST : 1;
    return {
      kind: 'zoom',
      factor: Math.exp(-delta * WHEEL_ZOOM_SENSITIVITY * (zoomSpeedMultiplier ?? 1) * inputBoost),
    };
  }
  if (isTrackpad) {
    return { kind: 'pan', dx: event.deltaX, dy: event.deltaY };
  }
  return { kind: 'pan', dx: event.shiftKey ? delta : 0, dy: event.altKey ? delta : 0 };
};

export const clickZoomTarget = (
  currentScale: number,
  maxScale: number,
  actualPixelsScale: number,
  savedScale: number | null,
  zoomToActualPixels: boolean | undefined,
) =>
  zoomToActualPixels
    ? Math.max(MIN_CLICK_ZOOM, Math.min(actualPixelsScale, maxScale))
    : (savedScale ?? Math.min(currentScale * 2, maxScale));

export const movedBeyondClick = (start: { x: number; y: number }, x: number, y: number) =>
  Math.abs(x - start.x) > CLICK_SLOP_PX || Math.abs(y - start.y) > CLICK_SLOP_PX;

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface ViewerView {
  zoom: number;
  center: [number, number];
}

export const FIT_VIEW: ViewerView = { zoom: 1, center: [0.5, 0.5] };

const fitScale = (win: Size, image: Size) => Math.min(win.width / image.width, win.height / image.height);

export const viewRect = (view: ViewerView, win: Size, image: Size) => {
  const scale = fitScale(win, image) * view.zoom;
  const width = image.width * scale;
  const height = image.height * scale;
  return { x: win.width / 2 - view.center[0] * width, y: win.height / 2 - view.center[1] * height, width, height };
};

export const maxZoom = (win: Size, image: Size, maxPercent = 1) =>
  Math.max(1, maxPercent / (fitScale(win, image) * getDevicePixelRatio()));

const clampAxis = (center: number, span: number, extent: number) =>
  span > extent ? Math.min(Math.max(center, extent / (2 * span)), 1 - extent / (2 * span)) : 0.5;

export const clampView = (view: ViewerView, win: Size, image: Size, maxPercent = 1): ViewerView => {
  const zoom = Math.min(Math.max(view.zoom, 1), maxZoom(win, image, maxPercent));
  const rect = viewRect({ zoom, center: view.center }, win, image);
  return {
    zoom,
    center: [clampAxis(view.center[0], rect.width, win.width), clampAxis(view.center[1], rect.height, win.height)],
  };
};

export const panBy = (view: ViewerView, dx: number, dy: number, win: Size, image: Size, maxPercent = 1): ViewerView => {
  const rect = viewRect(view, win, image);
  return clampView(
    { zoom: view.zoom, center: [view.center[0] - dx / rect.width, view.center[1] - dy / rect.height] },
    win,
    image,
    maxPercent,
  );
};

export const zoomAt = (
  view: ViewerView,
  zoom: number,
  point: Point,
  win: Size,
  image: Size,
  maxPercent = 1,
): ViewerView => {
  const current = viewRect(view, win, image);
  const anchorX = (point.x - current.x) / current.width;
  const anchorY = (point.y - current.y) / current.height;
  const next = viewRect({ ...view, zoom: Math.min(Math.max(zoom, 1), maxZoom(win, image, maxPercent)) }, win, image);
  return clampView(
    {
      zoom,
      center: [anchorX + (win.width / 2 - point.x) / next.width, anchorY + (win.height / 2 - point.y) / next.height],
    },
    win,
    image,
    maxPercent,
  );
};
