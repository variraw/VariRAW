import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import clsx from 'clsx';
import { ImageOff, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import Button from '../../ui/Button';
import Text from '../../ui/Text';
import { isPreviewInterrupted, renderPreviewUrl, type ImageRegion } from '../../ui/PreviewThumbnail';
import { debouncedSetHistory, useEditorActions } from '../../../hooks/useEditorActions';
import { croppedImageSize, useEditorStore } from '../../../store/useEditorStore';
import { useSettingsStore } from '../../../store/useSettingsStore';
import { useUIStore, type VariationSelection } from '../../../store/useUIStore';
import { TextVariants } from '../../../types/typography';
import { Panel } from '../../../types/ui';
import {
  Adjustments,
  BasicAdjustment,
  ColorAdjustment,
  DetailsAdjustment,
  getActiveTools,
} from '../../../utils/adjustments';
import {
  FIT_VIEW,
  clampView,
  interpretWheel,
  maxZoom,
  movedBeyondClick,
  panBy,
  viewRect,
  zoomAt,
  type Point,
  type Size,
  type ViewerView,
} from '../../../utils/canvasControls';
import { getDevicePixelRatio } from '../../../utils/displayScale';
import { isSameValue } from '../../../utils/editHistory';
import {
  getRelativeWhiteBalance,
  resolveWhiteBalance,
  withKelvinWhiteBalance,
  type WhiteBalance,
} from '../../../utils/whiteBalance';

export const VARIATION_SECTIONS = [
  {
    id: 'basic',
    label: 'editor.adjustments.sections.basic',
    parameters: [
      { id: BasicAdjustment.Exposure, label: 'adjustments.basic.exposure', tool: 'basic' },
      { id: BasicAdjustment.Contrast, label: 'adjustments.basic.contrast', tool: 'basic' },
      { id: BasicAdjustment.Highlights, label: 'adjustments.basic.highlights', tool: 'basic' },
      { id: BasicAdjustment.Shadows, label: 'adjustments.basic.shadows', tool: 'basic' },
      { id: BasicAdjustment.Whites, label: 'adjustments.basic.whites', tool: 'basic' },
      { id: BasicAdjustment.Blacks, label: 'adjustments.basic.blacks', tool: 'basic' },
      { id: BasicAdjustment.Brightness, label: 'adjustments.basic.brightness', tool: 'basic' },
    ],
  },
  {
    id: 'color',
    label: 'editor.adjustments.sections.color',
    parameters: [
      { id: ColorAdjustment.Temperature, label: 'adjustments.color.temperature', tool: 'whiteBalance' },
      { id: ColorAdjustment.Tint, label: 'adjustments.color.tint', tool: 'whiteBalance' },
      { id: ColorAdjustment.Vibrance, label: 'adjustments.color.vibrance', tool: 'colorPresence' },
      { id: ColorAdjustment.Saturation, label: 'adjustments.color.saturation', tool: 'colorPresence' },
    ],
  },
  {
    id: 'details',
    label: 'editor.adjustments.sections.details',
    parameters: [
      { id: DetailsAdjustment.Sharpness, label: 'adjustments.details.sharpness', tool: 'sharpening' },
      { id: DetailsAdjustment.Clarity, label: 'adjustments.details.clarity', tool: 'presence' },
      { id: DetailsAdjustment.Dehaze, label: 'adjustments.details.dehaze', tool: 'presence' },
      { id: DetailsAdjustment.Structure, label: 'adjustments.details.structure', tool: 'presence' },
    ],
  },
] as const;

export const VARIATION_PARAMETERS = VARIATION_SECTIONS.flatMap((section) => [...section.parameters]);
export type VariationParameter = (typeof VARIATION_PARAMETERS)[number];

export const COLOR_ONLY_VARIATIONS: string[] = [ColorAdjustment.Vibrance, ColorAdjustment.Saturation];
const BUTTON_CLASS = 'h-8 py-0! px-3! text-sm! font-medium!';
export const DEFAULT_GRID_SIZE = 3;
const GRID_GAP_PX = 8;
const MAX_ZOOM_PERCENT = 2;
const RENDER_DELAY_MS = 150;
const FULL_REGION: ImageRegion = [0, 0, 1, 1];

const roundValue = (value: number) => Math.round(value * 100) / 100;

const tileValue = (center: number, offset: number, step: number, max: number) => {
  const value = roundValue(roundValue(center) + offset * step);
  if (offset === 0 || Math.abs(value) <= max) return value;
  return roundValue(Math.abs(value) - step) < max ? Math.sign(value) * max : null;
};

let renderQueue = Promise.resolve();

const isWhiteBalance = (id: string): id is keyof WhiteBalance =>
  id === ColorAdjustment.Temperature || id === ColorAdjustment.Tint;

export const defaultVariationStep = ({ id }: VariationParameter) => (isWhiteBalance(id) ? 5 : 20);

export const useVariationStep = (parameter: VariationParameter) =>
  useSettingsStore((state) => state.appSettings?.variationSteps?.[parameter.id]) ?? defaultVariationStep(parameter);

export const useVariationColumns = () =>
  useSettingsStore((state) => state.appSettings?.variationColumns) ?? DEFAULT_GRID_SIZE;

export const useVariationRows = () =>
  useSettingsStore((state) => state.appSettings?.variationRows) ?? DEFAULT_GRID_SIZE;

export const adjacentVariation = (parameter: VariationParameter, direction: 1 | -1, skipped: string[]) => {
  const index = VARIATION_PARAMETERS.indexOf(parameter);
  return direction === 1
    ? VARIATION_PARAMETERS.slice(index + 1).find(({ id }) => !skipped.includes(id))
    : VARIATION_PARAMETERS.slice(0, index).findLast(({ id }) => !skipped.includes(id));
};

export const useVariationState = () => {
  const stored = useSettingsStore((state) => state.appSettings?.variationSkipped) ?? [];
  const parameterId = useUIStore((state) => state.variationParameter);
  const isMonochrome = useEditorStore((state) => !!state.adjustments.monochromeEnabled);
  const skipped = isMonochrome ? [...stored, ...COLOR_ONLY_VARIATIONS] : stored;
  const parameter = VARIATION_PARAMETERS.find(({ id }) => id === parameterId)!;
  const active = skipped.includes(parameterId)
    ? (adjacentVariation(parameter, 1, skipped) ?? adjacentVariation(parameter, -1, skipped)!)
    : parameter;
  return { active, skipped };
};

export const selectedVariation = (selection: VariationSelection | null, current: number) =>
  selection?.from === current ? selection.value : current;

export const variationValue = (
  adjustments: Adjustments,
  { id }: VariationParameter,
  asShotWhiteBalance: WhiteBalance | undefined,
): number => (isWhiteBalance(id) ? getRelativeWhiteBalance(asShotWhiteBalance, adjustments)[id] : adjustments[id] || 0);

export const withVariation = (
  adjustments: Adjustments,
  { id, tool }: VariationParameter,
  asShotWhiteBalance: WhiteBalance | undefined,
  value: number,
): Adjustments => {
  const activeTools = getActiveTools(adjustments);
  const next = {
    ...adjustments,
    activeTools: activeTools[tool] === false ? { ...activeTools, [tool]: true } : activeTools,
  };
  if (isWhiteBalance(id) && asShotWhiteBalance && adjustments.whiteBalance) {
    const target = resolveWhiteBalance(asShotWhiteBalance, { temperature: 0, tint: 0, [id]: value });
    return withKelvinWhiteBalance(next, {
      ...resolveWhiteBalance(asShotWhiteBalance, adjustments),
      [id]: target[id],
    });
  }
  return { ...next, [id]: value };
};

interface RenderTarget {
  region: ImageRegion;
  size: number;
}

const fullSize = (image: Size, columns: number, rows: number) => {
  const cell = { width: window.screen.width / columns, height: window.screen.height / rows };
  const { width, height } = viewRect(FIT_VIEW, cell, image);
  return Math.ceil(Math.max(width, height) * getDevicePixelRatio());
};

const visibleSpan = (offset: number, span: number, extent: number, pixels: number): [number, number] => {
  const start = Math.floor(Math.max(0, -offset / span) * pixels) / pixels;
  const end = Math.min(1, Math.ceil(Math.min(1, (extent - offset) / span) * pixels) / pixels);
  return [start, end - start];
};

const renderTarget = (view: ViewerView, cell: Size, image: Size): RenderTarget | null => {
  if (view.zoom <= 1) return null;
  const rect = viewRect(view, cell, image);
  const scale = Math.min(1, (rect.width * getDevicePixelRatio()) / image.width);
  const [x, width] = visibleSpan(rect.x, rect.width, cell.width, Math.round(image.width * scale));
  const [y, height] = visibleSpan(rect.y, rect.height, cell.height, Math.round(image.height * scale));
  return { region: [x, y, width, height], size: Math.round(Math.max(image.width, image.height) * scale) };
};

interface VariationImage {
  adjustments: Adjustments;
  region: ImageRegion;
  url: string;
}

const useVariationImage = (parameter: VariationParameter, value: number, target: RenderTarget | null) => {
  const adjustments = useEditorStore((state) => state.adjustments);
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const asShotWhiteBalance = useEditorStore((state) => state.selectedImage?.asShotWhiteBalance);
  const originalSize = useEditorStore((state) => state.originalSize);
  const [image, setImage] = useState<VariationImage | null>();

  useEffect(() => {
    if (!target) {
      setImage(undefined);
      return;
    }
    if (!isReady) return;
    let isCurrent = true;
    renderQueue = renderQueue.then(async () => {
      if (!isCurrent) return;
      try {
        const { region, size } = target;
        const url = await renderPreviewUrl(
          withVariation(adjustments, parameter, asShotWhiteBalance, value),
          size,
          region,
        );
        const decoder = new Image();
        decoder.src = url;
        await decoder.decode();
        if (isCurrent) setImage({ adjustments, region, url });
        else URL.revokeObjectURL(url);
      } catch (err) {
        if (!isCurrent || isPreviewInterrupted(err)) return;
        console.error('Failed to render variation:', err);
        setImage(null);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [adjustments, asShotWhiteBalance, isReady, originalSize, parameter, target, value]);

  useEffect(
    () => () => {
      if (image) URL.revokeObjectURL(image.url);
    },
    [image],
  );

  return image;
};

interface VariationTileProps {
  baseTarget: RenderTarget | null;
  isSelected: boolean;
  label: string;
  onSelect(): void;
  parameter: VariationParameter;
  rect: (Point & Size) | null;
  target: RenderTarget | null;
  value: number;
}

function VariationTile({
  baseTarget,
  isSelected,
  label,
  onSelect,
  parameter,
  rect,
  target,
  value,
}: VariationTileProps) {
  const adjustments = useEditorStore((state) => state.adjustments);
  const base = useVariationImage(parameter, value, baseTarget);
  const detail = useVariationImage(parameter, value, base?.adjustments === adjustments ? target : null);

  return (
    <button
      className={clsx(
        'relative min-w-0 min-h-0 rounded-md overflow-hidden bg-bg-primary flex items-center justify-center ring-2 transition-shadow',
        isSelected ? 'ring-accent' : 'ring-transparent hover:ring-border-color',
      )}
      onClick={onSelect}
    >
      {base && rect ? (
        [base, detail].map(
          (image) =>
            image && (
              <img
                key={image === base ? 'base' : image.url}
                src={image.url}
                alt={label}
                className="absolute max-w-none"
                draggable={false}
                style={{
                  left: rect.x + image.region[0] * rect.width,
                  top: rect.y + image.region[1] * rect.height,
                  width: image.region[2] * rect.width,
                  height: image.region[3] * rect.height,
                }}
              />
            ),
        )
      ) : base === null ? (
        <ImageOff size={20} className="text-text-secondary" />
      ) : (
        <Loader2 size={20} className="animate-spin text-text-secondary" />
      )}
      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-black/30 text-white text-xs backdrop-blur-xs shadow-md">
        {label}
      </span>
    </button>
  );
}

interface VariationsGridProps {
  onViewChange(update: (view: ViewerView) => ViewerView): void;
  parameter: VariationParameter;
  skipped: string[];
  view: ViewerView;
}

function VariationsGrid({ onViewChange, parameter, skipped, view: storedView }: VariationsGridProps) {
  const { t, i18n } = useTranslation();
  const isFullScreen = useUIStore((state) => state.isFullScreen);
  const { setAdjustments } = useEditorActions();
  const current = useEditorStore((state) =>
    variationValue(state.adjustments, parameter, state.selectedImage?.asShotWhiteBalance),
  );
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const asShotWhiteBalance = useEditorStore((state) => state.selectedImage?.asShotWhiteBalance);
  const selection = useUIStore((state) => state.variationSelection);
  const previous = adjacentVariation(parameter, -1, skipped);
  const step = useVariationStep(parameter);
  const columns = useVariationColumns();
  const rows = useVariationRows();
  const tileCount = columns * rows;

  const image = useEditorStore(
    useShallow((state) =>
      croppedImageSize(state.selectedImage, state.adjustments.orientationSteps, state.adjustments.crop),
    ),
  );
  const zoomSpeedMultiplier = useSettingsStore((state) => state.appSettings?.zoomSpeedMultiplier);
  const canvasInputMode = useSettingsStore((state) => state.appSettings?.canvasInputMode);
  const gridRef = useRef<HTMLDivElement>(null);
  const pressRef = useRef<Point | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [cell, setCell] = useState<Size | null>(null);
  const [target, setTarget] = useState<RenderTarget | null>(null);

  const baseSize = image && fullSize(image, columns, rows);
  const baseTarget = useMemo(() => (baseSize ? { region: FULL_REGION, size: baseSize } : null), [baseSize]);
  const view = useMemo(
    () => (cell && image ? clampView(storedView, cell, image, MAX_ZOOM_PERCENT) : storedView),
    [cell, image, storedView],
  );
  const rect = cell && image ? viewRect(view, cell, image) : null;
  const actualPixelsZoom = cell && image ? maxZoom(cell, image) : 1;

  useLayoutEffect(() => () => useUIStore.getState().setUI({ variationSelection: null }), []);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setCell({
        width: (width - (columns - 1) * GRID_GAP_PX) / columns,
        height: (height - (rows - 1) * GRID_GAP_PX) / rows,
      });
    });
    observer.observe(grid);
    return () => observer.disconnect();
  }, [columns, rows]);

  useEffect(() => {
    if (!cell || !image) return;
    const delay = target ? RENDER_DELAY_MS : 0;
    const timer = setTimeout(() => {
      const next = renderTarget(view, cell, image);
      setTarget((current) => (isSameValue(current, next) ? current : next));
    }, delay);
    return () => clearTimeout(timer);
  }, [cell, image, target, view]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || !cell || !image) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const tile = (event.target as HTMLElement).closest('button')?.getBoundingClientRect();
      if (!tile) return;
      const gesture = interpretWheel(event, zoomSpeedMultiplier, canvasInputMode);
      const point = { x: event.clientX - tile.x, y: event.clientY - tile.y };
      onViewChange((stored) => {
        const current = clampView(stored, cell, image, MAX_ZOOM_PERCENT);
        return gesture.kind === 'zoom'
          ? zoomAt(current, current.zoom * gesture.factor, point, cell, image, MAX_ZOOM_PERCENT)
          : panBy(current, -gesture.dx, -gesture.dy, cell, image, MAX_ZOOM_PERCENT);
      });
    };
    grid.addEventListener('wheel', handleWheel, { passive: false });
    return () => grid.removeEventListener('wheel', handleWheel);
  }, [canvasInputMode, cell, image, onViewChange, zoomSpeedMultiplier]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button === 0) pressRef.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const press = pressRef.current;
    if (!press || !(event.buttons & 1) || !cell || !image || view.zoom <= 1) return;
    if (!isDragging) {
      if (!movedBeyondClick(press, event.clientX, event.clientY)) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      setIsDragging(true);
    }
    const [dx, dy] = [event.clientX - press.x, event.clientY - press.y];
    pressRef.current = { x: event.clientX, y: event.clientY };
    onViewChange((stored) =>
      panBy(clampView(stored, cell, image, MAX_ZOOM_PERCENT), dx, dy, cell, image, MAX_ZOOM_PERCENT),
    );
  };

  const handlePointerEnd = () => {
    pressRef.current = null;
    setIsDragging(false);
  };

  const isStopScale = parameter.id === BasicAdjustment.Exposure || parameter.id === BasicAdjustment.Brightness;
  const max = isStopScale ? 5 : 100;
  const percentBase = isStopScale ? 1 : 100;
  const center = selectedVariation(selection, current);
  const percent = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 0,
    signDisplay: 'exceptZero',
    style: 'percent',
  });

  const commitAndOpen = (next: VariationParameter) => {
    if (center !== current) {
      debouncedSetHistory.flush();
      setAdjustments((prev: Adjustments) => withVariation(prev, parameter, asShotWhiteBalance, center));
      debouncedSetHistory.flush();
    }
    useUIStore.getState().setUI({ variationParameter: next.id });
  };

  const handleNext = () => {
    const next = adjacentVariation(parameter, 1, skipped);
    commitAndOpen(next ?? VARIATION_PARAMETERS.find(({ id }) => !skipped.includes(id))!);
    if (!next) useUIStore.getState().setPanel(Panel.Adjustments);
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col gap-2 p-2 bg-bg-secondary">
      <div
        ref={gridRef}
        className={clsx('grow min-h-0 grid touch-none', isDragging && 'cursor-grabbing')}
        onPointerCancel={handlePointerEnd}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        style={{
          gap: GRID_GAP_PX,
          gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
        }}
      >
        {Array.from({ length: tileCount }, (_, index) => {
          const offset = index - (tileCount - 1) / 2;
          const value = tileValue(center, offset, (step / 100) * percentBase, max);
          return value === null ? (
            <div key={`empty${offset}`} />
          ) : (
            <VariationTile
              key={value}
              baseTarget={baseTarget}
              isSelected={offset === 0}
              label={percent.format(value / percentBase)}
              onSelect={() => useUIStore.getState().setUI({ variationSelection: { from: current, value } })}
              parameter={parameter}
              rect={rect}
              target={target}
              value={value}
            />
          );
        })}
      </div>
      <div className="relative flex gap-2 shrink-0">
        {isFullScreen && (
          <Text
            variant={TextVariants.heading}
            className="absolute inset-0 flex items-center justify-center pointer-events-none"
          >
            {t(parameter.label)}
          </Text>
        )}
        <Button
          className={`bg-surface text-text-primary ${BUTTON_CLASS}`}
          onClick={() => onViewChange(() => FIT_VIEW)}
          disabled={view.zoom <= 1}
        >
          {t('editor.variations.fit')}
        </Button>
        <Button
          className={`mr-auto bg-surface text-text-primary ${BUTTON_CLASS}`}
          onClick={() => onViewChange((current) => ({ ...current, zoom: actualPixelsZoom }))}
          disabled={view.zoom === actualPixelsZoom}
        >
          {new Intl.NumberFormat(i18n.language, { style: 'percent' }).format(1)}
        </Button>
        <Button
          className={`bg-surface text-text-primary ${BUTTON_CLASS}`}
          onClick={() => previous && commitAndOpen(previous)}
          disabled={!isReady || !previous}
        >
          {t('editor.variations.back')}
        </Button>
        <Button className={BUTTON_CLASS} onClick={handleNext} disabled={!isReady}>
          {t('editor.variations.next')}
        </Button>
      </div>
    </div>
  );
}

function PhotoVariations() {
  const { active, skipped } = useVariationState();
  const [view, setView] = useState(FIT_VIEW);

  return <VariationsGrid key={active.id} onViewChange={setView} parameter={active} skipped={skipped} view={view} />;
}

export default function VariationsView() {
  const path = useEditorStore((state) => state.selectedImage?.path);

  return <PhotoVariations key={path} />;
}
