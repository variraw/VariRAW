import { useEffect, useState } from 'react';
import clsx from 'clsx';
import { ImageOff, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Button from '../../ui/Button';
import { isPreviewInterrupted, renderPreviewUrl } from '../../ui/PreviewThumbnail';
import { debouncedSetHistory, useEditorActions } from '../../../hooks/useEditorActions';
import { useEditorStore } from '../../../store/useEditorStore';
import { useUIStore } from '../../../store/useUIStore';
import { Panel } from '../../../types/ui';
import { Adjustments, BasicAdjustment, getActiveTools, isToolActive, setToolActive } from '../../../utils/adjustments';
import { getDevicePixelRatio } from '../../../utils/displayScale';

export const VARIATION_PARAMETERS = [
  { id: BasicAdjustment.Exposure, label: 'adjustments.basic.exposure', max: 5, percentBase: 1 },
  { id: BasicAdjustment.Contrast, label: 'adjustments.basic.contrast', max: 100, percentBase: 100 },
  { id: BasicAdjustment.Highlights, label: 'adjustments.basic.highlights', max: 100, percentBase: 100 },
  { id: BasicAdjustment.Shadows, label: 'adjustments.basic.shadows', max: 100, percentBase: 100 },
  { id: BasicAdjustment.Whites, label: 'adjustments.basic.whites', max: 100, percentBase: 100 },
  { id: BasicAdjustment.Blacks, label: 'adjustments.basic.blacks', max: 100, percentBase: 100 },
  { id: BasicAdjustment.Brightness, label: 'adjustments.basic.brightness', max: 5, percentBase: 1 },
] as const;

const GRID_SIZE = 3;
const STEP = 0.2;
const TILE_OFFSETS = Array.from(
  { length: GRID_SIZE * GRID_SIZE },
  (_, index) => index - (GRID_SIZE * GRID_SIZE - 1) / 2,
);

const roundValue = (value: number) => Math.round(value * 100) / 100;

const tileValue = (center: number, offset: number, step: number, max: number) => {
  const value = roundValue(center + offset * step);
  if (offset === 0 || Math.abs(value) <= max) return value;
  return roundValue(Math.abs(value) - step) < max ? Math.sign(value) * max : null;
};

let renderQueue = Promise.resolve();

const withVariation = (adjustments: Adjustments, parameter: BasicAdjustment, value: number): Adjustments => {
  const activeTools = getActiveTools(adjustments);
  return {
    ...adjustments,
    [parameter]: value,
    activeTools: isToolActive(activeTools, 'basic') ? activeTools : setToolActive(activeTools, 'basic', true),
  };
};

interface VariationTileProps {
  isSelected: boolean;
  label: string;
  onSelect(): void;
  parameter: BasicAdjustment;
  value: number;
}

function VariationTile({ isSelected, label, onSelect, parameter, value }: VariationTileProps) {
  const adjustments = useEditorStore((state) => state.adjustments);
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const originalSize = useEditorStore((state) => state.originalSize);
  const [url, setUrl] = useState<string | null>();

  useEffect(() => {
    if (!isReady) return;
    let isCurrent = true;
    renderQueue = renderQueue.then(async () => {
      if (!isCurrent) return;
      try {
        const size = Math.round((window.screen.width * getDevicePixelRatio()) / GRID_SIZE);
        const rendered = await renderPreviewUrl(withVariation(adjustments, parameter, value), size);
        if (isCurrent) setUrl(rendered);
        else URL.revokeObjectURL(rendered);
      } catch (err) {
        if (!isCurrent || isPreviewInterrupted(err)) return;
        console.error('Failed to render variation:', err);
        setUrl(null);
      }
    });
    return () => {
      isCurrent = false;
    };
  }, [adjustments, isReady, originalSize, parameter, value]);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  return (
    <button
      className={clsx(
        'relative min-w-0 min-h-0 rounded-md overflow-hidden bg-bg-primary flex items-center justify-center ring-2 transition-shadow',
        isSelected ? 'ring-accent' : 'ring-transparent hover:ring-border-color',
      )}
      onClick={onSelect}
    >
      {url ? (
        <img src={url} alt={label} className="absolute inset-0 w-full h-full object-contain" draggable={false} />
      ) : url === null ? (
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

function VariationsGrid({ parameter }: { parameter: BasicAdjustment }) {
  const { t, i18n } = useTranslation();
  const { setAdjustments } = useEditorActions();
  const current = useEditorStore((state) => state.adjustments[parameter] as number);
  const isReady = useEditorStore((state) => !!state.selectedImage?.isReady);
  const [selection, setSelection] = useState<{ from: number; value: number } | null>(null);

  const index = VARIATION_PARAMETERS.findIndex(({ id }) => id === parameter);
  const { max, percentBase } = VARIATION_PARAMETERS[index]!;
  const center = selection?.from === current ? selection.value : current;
  const percent = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 0,
    signDisplay: 'exceptZero',
    style: 'percent',
  });

  const handleNext = () => {
    const next = VARIATION_PARAMETERS[index + 1];
    if (center !== current) {
      debouncedSetHistory.flush();
      setAdjustments((prev: Adjustments) => withVariation(prev, parameter, center));
      debouncedSetHistory.flush();
    }
    const { setPanel, setUI } = useUIStore.getState();
    setUI({ variationParameter: (next ?? VARIATION_PARAMETERS[0]).id });
    if (!next) setPanel(Panel.Adjustments);
  };

  return (
    <div className="absolute inset-0 z-50 flex flex-col gap-2 p-2 bg-bg-secondary">
      <div
        className="grow min-h-0 grid gap-2"
        style={{
          gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))`,
          gridTemplateRows: `repeat(${GRID_SIZE}, minmax(0, 1fr))`,
        }}
      >
        {TILE_OFFSETS.map((offset) => {
          const value = tileValue(center, offset, STEP * percentBase, max);
          return value === null ? (
            <div key={`empty${offset}`} />
          ) : (
            <VariationTile
              key={value}
              isSelected={offset === 0}
              label={percent.format(value / percentBase)}
              onSelect={() => setSelection({ from: current, value })}
              parameter={parameter}
              value={value}
            />
          );
        })}
      </div>
      <div className="flex justify-end shrink-0">
        <Button onClick={handleNext} disabled={!isReady}>
          {t('editor.variations.next')}
        </Button>
      </div>
    </div>
  );
}

export default function VariationsView() {
  const path = useEditorStore((state) => state.selectedImage?.path);
  const parameter = useUIStore((state) => state.variationParameter);

  return <VariationsGrid key={`${path}:${parameter}`} parameter={parameter} />;
}
